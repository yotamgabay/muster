/** Writes approved notes to the lead's own repository through GitHub's REST API. No git and no clone. */
import { getSecret, getSettings, type Mode } from "../db";
import { ghRest } from "../sync/gh";
import { githubNet } from "../sync/github";
import { type Net, request, SyncError } from "../sync/http";
import { clock, fileName, filePath, markReplaced, type NoteFile, render } from "./markdown";
import * as store from "./store";

export function apiBase(host: string): string {
  if (host === "github.com") return "https://api.github.com";
  return host.endsWith(".ghe.com") ? `https://api.${host}` : `https://${host}/api/v3`;
}

export type Visibility = "public" | "internal" | "private";

interface Client {
  get: <T>(path: string) => Promise<T>;
  put: (path: string, body: object) => Promise<unknown>;
}

const WHAT = "the brain repository";
const NEEDS = "The token needs Contents: read and write on this repository.";

/** Host and sign-in come from Settings. `net` replaces the transport in tests. */
function client(mode: Mode, net?: Net): Client {
  const { githubHost: host, githubAuth: auth } = getSettings(mode);
  const token = auth === "token" ? (getSecret("githubToken", mode) ?? "") : "";
  if (auth === "token" && !token) throw new SyncError("Save a GitHub token in Settings first.");
  const transport = net ?? (auth === "cli" ? { ...githubNet(host, auth), fetch: ghRest(host) } : githubNet(host, auth));
  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "troop",
    ...(token && { authorization: `Bearer ${token}` }),
  };
  const call = <T>(method: string, path: string, body?: object) =>
    request<T>(
      transport,
      `${apiBase(host)}${path}`,
      { method, headers, ...(body && { body: JSON.stringify(body) }) },
      "GitHub",
      WHAT,
    );
  return {
    get: (path) => call("GET", path),
    put: async (path, body) => {
      try {
        return await call("PUT", path, body);
      } catch (e) {
        if (e instanceof SyncError && (e.status === 403 || e.status === 404))
          throw new SyncError(`${e.message} ${NEEDS}`, e.status);
        throw e;
      }
    },
  };
}

async function visibilityOf(api: Client, repo: string): Promise<Visibility> {
  const r = await api.get<{ visibility?: string; private?: boolean }>(`/repos/${repo}`);
  if (r.visibility === "public" || r.private === false) return "public";
  return r.visibility === "internal" ? "internal" : "private";
}

export const visibility = (mode: Mode, repo: string, net?: Net) => visibilityOf(client(mode, net), repo);

type Content = { content: string; sha: string };
const contentsPath = (repo: string, path: string) =>
  `/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

/** null when the file is not there. An empty repository answers the same way. */
async function read(api: Client, path: string): Promise<{ text: string; sha: string } | null> {
  try {
    const r = await api.get<Content>(path);
    return { text: Buffer.from(r.content, "base64").toString("utf8"), sha: r.sha };
  } catch (e) {
    if (e instanceof SyncError && e.status === 404) return null;
    throw e;
  }
}

/** Creates the file, unless it is already there with the same content. Another file is never overwritten. */
async function create(api: Client, path: string, text: string, message: string): Promise<void> {
  const there = await read(api, path);
  if (there?.text === text) return;
  try {
    await api.put(path, { message, content: base64(text) });
  } catch (e) {
    // A write whose answer was lost is sent again, and GitHub then says the file exists.
    if (e instanceof SyncError && e.status === 422 && (await read(api, path))?.text === text) return;
    throw e;
  }
}

async function pushOne(mode: Mode, api: Client, repo: string, n: store.BrainNote): Promise<string> {
  const found = n.replaces === null ? null : store.getNote(mode, n.replaces);
  // Links stay inside one repository.
  const old = found?.repo === repo && found.path ? found : null;
  const file: NoteFile = {
    uid: n.uid,
    day: n.day,
    text: n.text,
    kind: n.kind,
    meeting: n.meeting,
    speaker: n.speaker || "unknown",
    quote: n.quote,
    time: clock(n.at),
    replaces: old ? (old.path.split("/").at(-1) ?? null) : null,
  };
  const path = filePath(file);
  await create(api, contentsPath(repo, path), render(file), `Add note: ${n.text.slice(0, 60)}`);
  if (old) {
    const at = contentsPath(repo, old.path);
    const there = await read(api, at);
    if (there) {
      const next = markReplaced(there.text, fileName(file));
      if (next !== there.text)
        await api.put(at, { message: "Mark a note as replaced", content: base64(next), sha: there.sha });
    }
  }
  return path;
}

let queue: Promise<unknown> = Promise.resolve();

type Outcome = { ok: boolean; message: string };

/** Every waiting note gets the same error, so the Knowledge page shows each one, not only the first. */
function failWaiting(mode: Mode, message: string): Outcome {
  for (const { id } of store.unpushed(mode)) store.markError(mode, id, message);
  return { ok: false, message };
}

async function pushAll(mode: Mode, net?: Net): Promise<Outcome> {
  const done = { ok: true, message: "" };
  const off = "Brain is off. Set it up under Settings.";
  for (const { id } of store.unpushed(mode)) {
    // Read again: the row may have changed while an earlier note was on its way.
    const n = store.getNote(mode, id);
    if (!n) continue;
    if (store.meetingInfo(mode, n.meetingId)?.kind === "oneonone") {
      store.remove(mode, id);
      continue;
    }
    const s = getSettings(mode);
    // Turned off, or saved for another host: the notes wait, and say so.
    if (!s.brainRepo || s.brainHost !== s.githubHost) return failWaiting(mode, off);
    try {
      const api = client(mode, net);
      const seen = await visibilityOf(api, s.brainRepo);
      if (seen === "public") throw new SyncError("This repository is public, so nothing was written to it.");
      if (seen === "internal" && !s.brainInternal)
        throw new SyncError(
          "Everyone in your company can see this repository. Save it again under Settings to use it.",
        );
      const path = await pushOne(mode, api, s.brainRepo, n);
      store.markPushed(mode, id, s.brainRepo, path);
    } catch (e) {
      return failWaiting(mode, e instanceof SyncError ? e.message : "The note could not be written.");
    }
  }
  return done;
}

/** One push at a time, so two tabs cannot write the same note twice. Sample data is never written anywhere. */
export function push(mode: Mode, net?: Net): Promise<{ ok: boolean; message: string }> {
  if (mode !== "live") return Promise.resolve({ ok: true, message: "" });
  const run = queue.then(() => pushAll(mode, net));
  queue = run.catch(() => {});
  return run;
}
