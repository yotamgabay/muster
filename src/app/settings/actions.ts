"use server";
import { revalidatePath } from "next/cache";
import { isDay } from "@/lib/dates";
import {
  connectedSources,
  getMode,
  getSecret,
  getSettings,
  hasSecret,
  saveSettings,
  setHoliday,
  setMode,
  setSecret,
} from "@/lib/db";
import { syncFailed } from "@/lib/freshness";
import { chatModels } from "@/lib/meetings/litellm";
import { syncGithub, syncJira } from "@/lib/sync";
import { checkGithub, githubNet } from "@/lib/sync/github";
import { isToken, SyncError } from "@/lib/sync/http";
import {
  normalizeGithubHost,
  normalizeJiraSite,
  normalizeLlmUrl,
  normalizeRepo,
  PROJECT_KEY,
} from "@/lib/sync/validate";
import { failedBuild, installed, latestBuild, systemOf } from "@/lib/update";

/** `saved` is true when the form's values were stored, even if the check then failed. */
export type Result = { ok: boolean; message: string; saved?: boolean };
/** `latest` is null when the newest release could not be read; `error` then says so. */
export type UpdateCheck = { build: number | null; latest: number | null; failed: number | null; error?: string };

const fail = (message: string): Result => ({ ok: false, message });
function done(message: string): Result {
  revalidatePath("/", "layout");
  return { ok: true, message };
}
/** Arguments arrive from the network, so nothing is trusted to have the declared type. */
const text = (f: unknown, name: string) => {
  const v = f instanceof FormData ? f.get(name) : null;
  return typeof v === "string" ? v.trim() : "";
};
const list = (s: string, by: RegExp) => [
  ...new Set(
    s
      .split(by)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];
const DEMO = "Connections are off while you are looking at the sample team. Switch to your own data first.";

export async function switchMode(mode: unknown): Promise<Result> {
  if (mode !== "demo" && mode !== "live") return fail("Choose sample team or your own data.");
  setMode(mode);
  return done(mode === "live" ? "Now showing your own data." : "Now showing the sample team.");
}

export async function saveJiraConnection(form: FormData): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  const site = normalizeJiraSite(text(form, "site"));
  if (!site) return fail("Enter your Jira Cloud site, such as yourteam.atlassian.net.");
  const email = text(form, "email");
  if (email.length > 254 || !/^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(email))
    return fail("Enter the email address of your Atlassian account.");
  const token = text(form, "token");
  if (token && !isToken(token)) return fail("That does not look like an API token. Paste it again without spaces.");
  const projects = list(text(form, "projects"), /[\s,]+/).map((p) => p.toUpperCase());
  if (!projects.length || projects.length > 50 || !projects.every((p) => PROJECT_KEY.test(p)))
    return fail("Enter project keys separated by commas, such as ABC, WEB.");
  const board = text(form, "board");
  if (board && !/^[1-9]\d{0,9}$/.test(board))
    return fail("The board ID is the number at the end of the board's address.");
  const previous = getSettings().jiraSite;
  if (!token && hasSecret("jiraToken") && previous && previous !== site)
    return fail("Enter the API token again to use a different site.");
  saveSettings({ jiraSite: site, jiraEmail: email, jiraProjects: projects, jiraBoardId: board ? Number(board) : null });
  if (token) setSecret("jiraToken", token);
  return done(hasSecret("jiraToken") ? "Jira connection saved." : "Saved. Add an API token before syncing.");
}

const BAD_HOST = "Enter your GitHub host, such as github.com, acme.ghe.com or github.acme.com.";
const BAD_TOKEN = "That does not look like a token. Paste it again without spaces.";

/** Host, sign-in method and typed token. A string means the input was refused. */
function githubAccess(form: unknown) {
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
function repoList(form: unknown, host: string): string[] | string {
  const lines = list(text(form, "repos"), /[\n,]+/);
  if (lines.length > 50) return "Add at most 50 repositories.";
  const repos = lines.map((l) => normalizeRepo(l, host));
  const bad = lines.find((_, i) => !repos[i])?.slice(0, 60);
  if (bad?.includes("/")) return `"${bad}" is not in owner/repo form or is not on ${host}.`;
  if (bad) return `"${bad}" needs its owner too, such as your-org/${bad}. You can also paste its address.`;
  // GitHub ignores case in names, so the same repository typed twice is kept once.
  return [...new Map(repos.flatMap((r) => (r ? [[r.toLowerCase(), r] as const] : []))).values()];
}

export async function saveGithubConnection(form: FormData): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  const access = githubAccess(form);
  if (typeof access === "string") return fail(access);
  const { host, auth, token } = access;
  const repos = repoList(form, host);
  if (typeof repos === "string") return fail(repos);
  saveSettings({ githubHost: host, githubAuth: auth, githubRepos: repos });
  // With the CLI no token is kept.
  if (auth === "cli") setSecret("githubToken", null);
  else if (token) setSecret("githubToken", token);
  return done(
    auth === "cli" || hasSecret("githubToken") ? "GitHub connection saved." : "Saved. Add a token before syncing.",
  );
}

/** Tries the sign-in on screen without saving it. */
export async function checkGithubConnection(form: FormData): Promise<Result> {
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

/** Saves first and checks after: with the VPN off, the settings are right and only the check fails. */
export async function saveLlm(form: FormData): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  const url = normalizeLlmUrl(text(form, "url"));
  if (!url) return fail("Enter the address of your LiteLLM server, such as https://litellm.yourcompany.com.");
  const key = text(form, "token");
  if (key && !isToken(key)) return fail(BAD_TOKEN);
  const previous = getSettings().llmUrl;
  // A saved key belongs to the server it was saved for and must never be sent to another one.
  if (!key && hasSecret("llmKey") && previous && previous !== url)
    return fail("Enter the key again to use a different server.");
  saveSettings({ llmUrl: url });
  if (key) setSecret("llmKey", key);
  revalidatePath("/", "layout");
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
export async function removeLlm(): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  setSecret("llmKey", null);
  saveSettings({ llmUrl: "", summaryModel: "" });
  return done("LiteLLM disconnected.");
}

export async function removeToken(source: unknown): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  if (source !== "jira" && source !== "github") return fail("Unknown connection.");
  setSecret(source === "jira" ? "jiraToken" : "githubToken", null);
  return done("Token removed.");
}

export async function syncNow(source: unknown): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  if (source !== "jira" && source !== "github") return fail("Unknown connection.");
  const result = await (source === "jira" ? syncJira() : syncGithub());
  revalidatePath("/", "layout");
  return result;
}

/** Syncs every connected service at once. Each saves on its own, so one failure does not stop the other. */
export async function syncConnected(): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  const sources = connectedSources();
  if (!sources.length) return fail("Connect Jira or GitHub in Settings first.");
  const results = await Promise.all(sources.map((s) => syncNow(s)));
  const failedSources = sources.filter((_, i) => results[i]?.ok === false);
  if (failedSources.length) return fail(syncFailed(failedSources));
  return { ok: true, message: "Synced." };
}

export async function saveStages(form: FormData): Promise<Result> {
  const stages = ["devStatuses", "reviewStatuses", "doneStatuses", "blockedStatuses"].map((k) =>
    list(text(form, k), /,/),
  );
  // Blocked may be empty: not every team has such a status.
  if (stages.slice(0, 3).some((s) => !s.length)) return fail("Each stage needs at least one status name.");
  if (stages.some((s) => s.length > 30 || s.some((x) => x.length > 80)))
    return fail("That is too many or too long status names.");
  const all = stages.flat().map((s) => s.toLowerCase());
  if (new Set(all).size !== all.length) return fail("A status can belong to one stage only.");
  saveSettings({
    devStatuses: stages[0],
    reviewStatuses: stages[1],
    doneStatuses: stages[2],
    blockedStatuses: stages[3],
  });
  return done("Workflow stages saved.");
}

export async function saveWorkWeek(form: FormData): Promise<Result> {
  const raw = form instanceof FormData ? form.getAll("day") : [];
  if (!raw.every((d) => typeof d === "string" && /^[0-6]$/.test(d))) return fail("Choose days of the week.");
  const workWeek = [...new Set(raw.map(Number))].sort((a, b) => a - b);
  if (!workWeek.length) return fail("Choose at least one working day.");
  saveSettings({ workWeek });
  return done("Working week saved.");
}

/** An unticked box sends nothing, so a missing field means off. */
export async function saveHebrewHolidays(form: FormData): Promise<Result> {
  if (!(form instanceof FormData)) return fail("Choose whether to show Hebrew holidays.");
  const value = form.get("hebrewHolidays");
  if (value !== null && value !== "on") return fail("Choose whether to show Hebrew holidays.");
  saveSettings({ hebrewHolidays: value === "on" });
  return done("Hebrew holidays saved.");
}

/** Which model writes the words of a transcript. Anything else is refused and the old choice stays. */
export async function saveWordsModel(value: unknown): Promise<Result> {
  if (value !== "fast" && value !== "accurate") return fail("Choose the fast or the most accurate words model.");
  saveSettings({ wordsModel: value });
  return done("Saved.");
}

export async function addHoliday(form: FormData): Promise<Result> {
  const day = text(form, "day"),
    name = text(form, "name");
  if (!isDay(day) || day < "2000-01-01" || day > "2100-12-31") return fail("Choose a date.");
  if (!name || name.length > 80) return fail("Give the holiday a name of up to 80 characters.");
  setHoliday(day, name);
  return done("Holiday saved.");
}

export async function removeHoliday(day: unknown): Promise<Result> {
  if (!isDay(day)) return fail("Unknown date.");
  setHoliday(day, null);
  return done("Holiday removed.");
}

export async function saveHistory(form: FormData): Promise<Result> {
  const historyDays = Number(text(form, "historyDays"));
  if (![30, 60, 90, 180].includes(historyDays)) return fail("Choose 30, 60, 90 or 180 days.");
  saveSettings({ historyDays });
  return done("History window saved.");
}

const UPDATE_CHECK_FAILED = "Could not check for updates. Check the internet connection, then try again.";
const SIX_HOURS = 6 * 60 * 60_000;
const ONE_HOUR = 60 * 60_000;
/**
 * Global, because pages can get their own copy of this module. A failed check (`latest` null) is kept too, so that
 * a network which drops GitHub does not hold up every page load.
 */
const shared = globalThis as {
  musterLatest?: { at: number; latest: number | null };
  musterUpdating?: boolean;
  musterRestarting?: boolean;
};

/** The newest build on GitHub, checked at most every six hours unless `force` is true. Nothing is sent from a source checkout. */
export async function checkUpdate(force?: unknown): Promise<UpdateCheck> {
  const me = installed();
  if (!me || !systemOf()) return { build: null, latest: null, failed: null };
  const failed = failedBuild(me.root);
  const answer = (latest: number | null): UpdateCheck =>
    latest === null
      ? { build: me.build, latest: null, failed, error: UPDATE_CHECK_FAILED }
      : { build: me.build, latest, failed };
  const cached = shared.musterLatest;
  if (force !== true && cached && Date.now() - cached.at < (cached.latest === null ? ONE_HOUR : SIX_HOURS))
    return answer(cached.latest);
  const latest = await latestBuild().catch(() => null);
  shared.musterLatest = { at: Date.now(), latest };
  return answer(latest);
}
