/**
 * Passive listening on this computer: one worker process of its own (as talk.ts does), fed the lead's sound. The
 * worker reports passages of talk; only the ones that match what the team works with are kept as notes.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { constants, setPriority } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DIR, getSettings } from "../db";
import { RECORDED } from "../meetings/recording";
import { listTeamWords } from "../meetings/store";
import { replaceWords } from "../meetings/words";
import { judge, termsFrom } from "./match";
import { addNote, deleteSince } from "./store";

/** Nothing heard for this long: the worker is stopped, so nothing is decoded in silence. */
export const QUIET_MS = 15_000;
/** Forget the last part: notes made this long ago or less are deleted. */
export const FORGET_MS = 2 * 60_000;
/** Sound that may wait for a worker that does not read yet: 60 s of 16 kHz, 16 bit, mono. */
export const QUEUE_BYTES = 60 * 16_000 * 2;

export type Report = { mb: number; cpu: number; share: number; error: string };
type Listen = {
  child?: ChildProcess;
  quiet?: ReturnType<typeof setTimeout>;
  report: Report;
  /** Workers that were stopped and may still be writing down what is open. Forget kills them all. */
  children: Set<ChildProcess>;
  /** Workers that were killed: what they say after that is dropped. */
  killed: WeakSet<ChildProcess>;
};

/** One listener for the whole computer. Global, because pages can get their own copy of this module. */
const shared = globalThis as { troopListen?: Listen };
const state = (): Listen => {
  if (!shared.troopListen) shared.troopListen = { report: fresh(), children: new Set(), killed: new WeakSet() };
  return shared.troopListen;
};

const fresh = (): Report => ({ mb: 0, cpu: 0, share: 0, error: "" });

export const listening = (): boolean => !!state().child;
export const current = (): Report => ({ ...state().report });

/**
 * Sound from the page: starts the worker on the first piece, and hands the sound on. A worker that failed stays
 * stopped until the page stops it, so a broken model is not started again every two seconds.
 */
export function feed(bytes: Uint8Array): Report {
  const s = state();
  if (!s.child) {
    if (s.report.error) return current();
    s.report = fresh();
    start(s);
  }
  // While the models are fetched the worker does not read yet: sound beyond a minute is not kept.
  if ((s.child?.stdin?.writableLength ?? 0) <= QUEUE_BYTES) s.child?.stdin?.write(bytes);
  arm(s);
  return current();
}

/** Ends the sound: the worker writes down what is open and goes away. Passages it reports still count. */
export function stop() {
  const s = state();
  clearTimeout(s.quiet);
  const child = s.child;
  s.child = undefined;
  s.report = fresh();
  if (child) s.children.add(child);
  child?.stdin?.end();
}

/** Kills the workers, dropping the part open now, and deletes the notes of the last two minutes. */
export function forget(): number {
  const s = state();
  clearTimeout(s.quiet);
  const child = s.child;
  s.child = undefined;
  s.report = fresh();
  if (child) s.children.add(child);
  for (const c of s.children) {
    s.killed.add(c);
    c.kill();
  }
  s.children.clear();
  return deleteSince(Date.now() - FORGET_MS);
}

const arm = (s: Listen) => {
  clearTimeout(s.quiet);
  s.quiet = setTimeout(() => {
    if (!s.child) return;
    const child = s.child;
    s.killed.add(child);
    child.kill();
    s.child = undefined;
    s.report = fresh();
  }, QUIET_MS);
};

function start(s: Listen) {
  const root = /*turbopackIgnore: true*/ process.cwd();
  const child = spawn(
    process.execPath,
    ["--no-warnings", "--use-system-ca", join(root, "src", "worker", "listen.ts"), join(DIR, "models")],
    {
      cwd: root,
      env: { ...process.env, NODE_OPTIONS: "", NODE_USE_ENV_PROXY: "1" },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  // Below normal priority: the lead's other work comes first.
  if (child.pid) {
    try {
      setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Not every system allows it; the worker runs at the normal priority then.
    }
  }
  s.child = child;
  createInterface({ input: child.stdout as NodeJS.ReadableStream }).on("line", (line) => {
    if (s.killed.has(child)) return;
    try {
      receive(s, JSON.parse(line));
    } catch {
      // Not a report: nothing to read.
    }
  });
  child.stdin?.on("error", () => {});
  const gone = () => {
    // Stopped on purpose: the worker is no longer the current one, and its last reports were read above.
    if (s.child !== child) return;
    s.child = undefined;
    clearTimeout(s.quiet);
    // A crash is shown, and is not tried again until the page stops listening.
    s.report.error ||= "The speech engine stopped.";
  };
  // A worker that cannot start reports an error, and then closes: both end it the same way.
  child.on("error", gone);
  child.on("close", gone);
  child.on("close", () => s.children.delete(child));
}

type Line = { passage: string } | { mb: number; cpu: number } | { stage: string; share: number } | { error: string };

function receive(s: Listen, r: Line) {
  if ("passage" in r) return keep(r.passage);
  if ("mb" in r) {
    s.report.mb = r.mb;
    s.report.cpu = r.cpu;
  } else if ("stage" in r) s.report.share = r.share;
  else if ("error" in r) s.report.error = r.error;
}

/** A passage is kept only when it matches the team's words, projects, repos or a ticket, and says why or what was decided. */
function keep(text: string) {
  const words = listTeamWords(RECORDED);
  const s = getSettings(RECORDED);
  const found = judge(text, termsFrom(words, s.jiraProjects, s.githubRepos));
  if (!found) return;
  addNote(found.topic, replaceWords(text, words));
}
