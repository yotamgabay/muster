import { getMode, getSecret, getSettings, hasSecret, saveSettings } from "@/lib/db";
import { chatModels, checkModel } from "@/lib/meetings/litellm";
import { LITE } from "@/lib/meetings/models";
import { checkGithub, githubNet } from "@/lib/sync/github";
import { isToken, SyncError } from "@/lib/sync/http";
import { normalizeGithubHost, normalizeRepo } from "@/lib/sync/validate";
import { explain, failedBuild, failedReason, installed, latestBuild, SOURCE, systemOf } from "@/lib/update";
import type { Result } from "./actions";

/**
 * The checks that wait for another server. They run from api/check as plain requests, never as server actions: a
 * server action waits its turn behind the others in the tab, so a check that waits minutes would hold up every save.
 */
const fail = (message: string): Result => ({ ok: false, message });
export const DEMO = "Connections are off while you are looking at the sample team. Switch to your own data first.";
export const BAD_TOKEN = "That does not look like a token. Paste it again without spaces.";

/**
 * `latest` is null when the newest release could not be read; `error` then says why. `why` says why the launcher
 * gave up on the build named in `failed`, when it said.
 */
export type UpdateCheck = {
  build: number | null;
  latest: number | null;
  failed: number | null;
  error?: string;
  why?: string;
};
const UPDATE_CHECK_FAILED = "Could not check for updates. Check the internet connection, then try again.";
const SIX_HOURS = 6 * 60 * 60_000;
const ONE_HOUR = 60 * 60_000;
/**
 * Global, because pages can get their own copy of this module. A failed check (`latest` null) is kept too, with its
 * error, so that a network which drops GitHub does not hold up every page load.
 */
const shared = globalThis as { musterLatest?: { at: number; latest: number | null; error?: string } };

/** The newest build, with the reason when the check failed. Never throws. */
async function fetchLatest(): Promise<{ latest: number | null; error?: string }> {
  try {
    const latest = await latestBuild(SOURCE, []);
    return latest === null ? { latest, error: UPDATE_CHECK_FAILED } : { latest };
  } catch (e) {
    return { latest: null, error: `Could not check for updates. ${explain(e, "check").reason}` };
  }
}

/** The newest build on GitHub, checked at most every six hours unless `force` is true. Nothing is sent from a source checkout. */
export async function checkUpdate(force?: unknown): Promise<UpdateCheck> {
  const me = installed();
  if (!me || !systemOf()) return { build: null, latest: null, failed: null };
  const failed = failedBuild(me.root);
  const why = failed === null ? undefined : failedReason(me.root, failed);
  const answer = (latest: number | null, error?: string): UpdateCheck => ({
    build: me.build,
    latest,
    failed,
    ...(latest === null && { error: error ?? UPDATE_CHECK_FAILED }),
    ...(why !== undefined && { why }),
  });
  const cached = shared.musterLatest;
  if (force !== true && cached && Date.now() - cached.at < (cached.latest === null ? ONE_HOUR : SIX_HOURS))
    return answer(cached.latest, cached.error);
  const { latest, error } = await fetchLatest();
  shared.musterLatest = { at: Date.now(), latest, ...(error !== undefined && { error }) };
  return answer(latest, error);
}

/** Arguments arrive from the network, so nothing is trusted to have the declared type. */
export const text = (f: unknown, name: string) => {
  const v = f instanceof FormData ? f.get(name) : null;
  return typeof v === "string" ? v.trim() : "";
};
export const list = (s: string, by: RegExp) => [
  ...new Set(
    s
      .split(by)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];

const BAD_HOST = "Enter your GitHub host, such as github.com, acme.ghe.com or github.acme.com.";

/** Host, sign-in method and typed token. A string means the input was refused. */
export function githubAccess(form: unknown) {
  const host = normalizeGithubHost(text(form, "host"));
  if (!host) return BAD_HOST;
  const auth = text(form, "auth");
  if (auth !== "cli" && auth !== "token") return "Choose how to sign in to GitHub.";
  const token = auth === "token" ? text(form, "token") : "";
  if (token && !isToken(token)) return BAD_TOKEN;
  // A saved token belongs to the host it was saved for and must never be sent to another one.
  const stale = auth === "token" && !token && hasSecret("githubToken") && getSettings().githubHost !== host;
  if (stale) return "Enter the token again to use a different host.";
  return { host, auth, token } as const;
}

/** The repositories typed in. A string means the input was refused. */
export function repoList(form: unknown, host: string): string[] | string {
  const lines = list(text(form, "repos"), /[\n,]+/);
  if (lines.length > 50) return "Add at most 50 repositories.";
  const repos = lines.map((l) => normalizeRepo(l, host));
  const bad = lines.find((_, i) => !repos[i])?.slice(0, 60);
  if (bad?.includes("/")) return `"${bad}" is not in owner/repo form or is not on ${host}.`;
  if (bad) return `"${bad}" needs its owner too, such as your-org/${bad}. You can also paste its address.`;
  // GitHub ignores case in names, so the same repository typed twice is kept once.
  return [...new Map(repos.flatMap((r) => (r ? [[r.toLowerCase(), r] as const] : []))).values()];
}

/** Tries the GitHub sign-in on screen without saving it. */
export async function checkGithubForm(form: FormData): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  const access = githubAccess(form);
  if (typeof access === "string") return fail(access);
  const token = access.auth === "token" ? access.token || getSecret("githubToken") || "" : "";
  const repos = repoList(form, access.host);
  if (typeof repos === "string") return fail(repos);
  try {
    const login = await checkGithub({ ...access, token }, githubNet(access.host, access.auth), repos);
    const read = repos.length
      ? ` ${repos.length === 1 ? "The repository" : `All ${repos.length} repositories`} can be read.`
      : "";
    return { ok: true, message: `Connected to ${access.host} as ${login}.${read}` };
  } catch (e) {
    return fail(e instanceof SyncError ? e.message : "The check failed unexpectedly.");
  }
}

/** Checks the LiteLLM server and key already saved. The key is read here, so the browser never sends it again. */
export async function checkLlm(): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  const url = getSettings().llmUrl;
  if (!url) return fail("Save the address of your LiteLLM server first.");
  // Recorded only while this address is still the saved one and the data set is still live.
  const record = (failed: boolean) => {
    if (getMode() === "live" && getSettings().llmUrl === url) saveSettings({ llmFailed: failed });
  };
  try {
    const n = (await chatModels({ url, key: getSecret("llmKey") ?? "" })).length;
    record(false);
    return {
      ok: true,
      saved: true,
      message: `Connected. ${n === 1 ? "1 model" : `${n} models`} to choose from.`,
    };
  } catch (e) {
    record(true);
    const message = e instanceof SyncError ? `Saved. ${e.message}` : "Saved, but the check failed unexpectedly.";
    return { ok: false, saved: true, message };
  }
}

/**
 * Tries a model name typed by hand with one tiny request. On success it is saved, and used for summaries and questions
 * whenever the list of models gives nothing.
 */
export async function checkLlmModel(form: FormData): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  const { llmUrl: url } = getSettings();
  if (!url) return fail("Save the address of your LiteLLM server first.");
  const model = text(form, "model");
  if (!model || model.length > 100 || /\s/.test(model))
    return fail("Type one model name, exactly as LiteLLM lists it, such as gpt-4o.");
  try {
    await checkModel({ url, key: getSecret("llmKey") ?? "" }, model);
  } catch (e) {
    // A server that could not be reached (no HTTP status) makes the row say so; a refused model name does not.
    if (e instanceof SyncError && e.status === undefined && getSettings().llmUrl === url)
      saveSettings({ llmFailed: true });
    const message = e instanceof SyncError ? e.message : "The check failed unexpectedly.";
    return { ok: false, saved: true, message };
  }
  saveSettings({ llmModel: model, summaryModel: LITE + model, llmFailed: false });
  return { ok: true, saved: true, message: `Connected. ${model} can write summaries.` };
}
