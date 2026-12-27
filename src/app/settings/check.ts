import { getMode, getSecret, getSettings, hasSecret } from "@/lib/db";
import { chatModels } from "@/lib/meetings/litellm";
import { checkGithub, githubNet } from "@/lib/sync/github";
import { isToken, SyncError } from "@/lib/sync/http";
import { normalizeGithubHost, normalizeRepo } from "@/lib/sync/validate";
import type { Result } from "./actions";

/**
 * The checks that wait for another server. They run from api/check as plain requests, never as server actions: a
 * server action waits its turn behind the others in the tab, so a check that waits minutes would hold up every save.
 */
const fail = (message: string): Result => ({ ok: false, message });
export const DEMO = "Connections are off while you are looking at the sample team. Switch to your own data first.";
export const BAD_TOKEN = "That does not look like a token. Paste it again without spaces.";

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
  try {
    const n = (await chatModels({ url, key: getSecret("llmKey") ?? "" })).length;
    if (!n) return { ok: false, saved: true, message: "Saved, but this key cannot use any model that writes text." };
    return {
      ok: true,
      saved: true,
      message: `Connected. ${n === 1 ? "1 model" : `${n} models`} to choose from.`,
    };
  } catch (e) {
    const message = `Saved, but the check failed. ${e instanceof SyncError ? e.message : ""}`.trim();
    return { ok: false, saved: true, message };
  }
}
