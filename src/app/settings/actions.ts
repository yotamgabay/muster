"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { isDay } from "@/lib/dates";
import {
  clearEstimates,
  getMode,
  getSettings,
  hasSecret,
  saveSettings,
  setHoliday,
  setMode,
  setSecret,
} from "@/lib/db";
import { beginSignIn, revoke } from "@/lib/google";
import { LITE } from "@/lib/meetings/models";
import * as store from "@/lib/meetings/store";
import { isToken } from "@/lib/sync/http";
import { normalizeJiraSite, normalizeLlmUrl, PROJECT_KEY } from "@/lib/sync/validate";
import { BAD_TOKEN, DEMO, githubAccess, list, repoList, text } from "./check";
import { fieldLabels } from "./field-labels";

/** `saved` is true when the form's values were stored, even if the check then failed. */
export type Result = { ok: boolean; message: string; saved?: boolean };

const fail = (message: string): Result => ({ ok: false, message });
const STALE = "Troop now shows other data than this page. Reload the page.";
function done(message: string): Result {
  revalidatePath("/", "layout");
  return { ok: true, message };
}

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
  // Another site has other fields, so the pick and everything read through it no longer mean anything.
  if (previous && previous !== site) {
    saveSettings({ estimateField: null, jiraFields: [], estimateReadId: null });
    clearEstimates();
  }
  if (token) setSecret("jiraToken", token);
  return done(hasSecret("jiraToken") ? "Jira connection saved." : "Saved. Add an API token before syncing.");
}

/** The team's estimate field, chosen from the fields of the last sync. Empty or "none" picks no field. */
export async function saveEstimateField(page: unknown, form: FormData): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (getMode() === "demo") return fail(DEMO);
  const typed = text(form, "field");
  const { jiraFields = [], estimateField } = getSettings();
  const found =
    typed === "" || typed.toLowerCase() === "none"
      ? null
      : fieldLabels(jiraFields).find((f) => f.label === typed || f.id === typed);
  if (found === undefined) return fail("Choose a field from the list.");
  const next = found && { id: found.id, name: found.name };
  if ((next?.id ?? null) !== (estimateField?.id ?? null)) {
    saveSettings({ estimateField: next });
    clearEstimates();
  }
  return done("Estimate field saved.");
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

/** Only saves. The check waits on the server, so it is a request of its own (api/check), not part of this action. */
export async function saveLlm(form: FormData): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  const url = normalizeLlmUrl(text(form, "url"));
  if (!url) return fail("Enter the address of your LiteLLM server, such as https://litellm.yourcompany.com.");
  const key = text(form, "token");
  if (key && !isToken(key)) return fail(BAD_TOKEN);
  const { llmUrl: previous, summaryModel } = getSettings();
  // A saved key belongs to the server it was saved for and must never be sent to another one.
  if (!key && hasSecret("llmKey") && previous && previous !== url)
    return fail("Enter the key again to use a different server.");
  // A model typed by hand, or a LiteLLM model in use, belongs to the server it was used on. A local Ollama choice stays.
  const moved = previous !== url;
  saveSettings({
    llmUrl: url,
    ...(moved
      ? { llmModel: "", llmFailed: false, ...(summaryModel.startsWith(LITE) ? { summaryModel: "" } : {}) }
      : {}),
  });
  if (key) setSecret("llmKey", key);
  return { ...done("Saved."), saved: true };
}
export async function removeLlm(): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  setSecret("llmKey", null);
  saveSettings({ llmUrl: "", summaryModel: "", llmModel: "", llmFailed: false });
  return done("LiteLLM disconnected.");
}

/**
 * Saves the client ID and secret, then returns the Google page to open. The sign-in itself ends at the callback route.
 * A changed client ID needs its secret again and drops the old tokens.
 */
export async function connectGoogle(form: FormData): Promise<Result & { url?: string }> {
  if (getMode() === "demo") return fail(DEMO);
  const clientId = text(form, "clientId");
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId))
    return fail("Paste the client ID, which ends in .apps.googleusercontent.com.");
  const secret = text(form, "secret");
  if (secret.length > 200) return fail("That does not look like a client secret. Paste it again.");
  const changed = getSettings("live").googleClientId !== clientId;
  if (changed && !secret) return fail("A different client ID needs its client secret again.");
  if (!secret && !hasSecret("googleSecret", "live")) return fail("Enter the client secret.");
  // The browser comes back to this same loopback address, so the sign-in must start from one.
  const host = (await headers()).get("host") ?? "";
  const port = /^(?:127\.0\.0\.1|localhost):(\d{1,5})$/.exec(host);
  if (!port) return fail("Open Troop at 127.0.0.1 or localhost to connect Google Calendar.");
  if (changed) {
    setSecret("googleRefresh", null, "live");
    setSecret("googleAccess", null, "live");
  }
  if (secret) setSecret("googleSecret", secret, "live");
  saveSettings({ googleClientId: clientId, googleExpired: false }, "live");
  const url = beginSignIn(clientId, `http://127.0.0.1:${port[1]}/api/google/callback`, host);
  return { ok: true, message: "Opening Google…", url };
}

/** Revokes the sign-in where Google can be reached, then forgets the ID, the secret and the tokens. Event marks stay. */
export async function disconnectGoogle(): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  await revoke();
  setSecret("googleRefresh", null, "live");
  setSecret("googleAccess", null, "live");
  setSecret("googleSecret", null, "live");
  saveSettings({ googleClientId: "", googleExpired: false }, "live");
  return done("Google Calendar disconnected.");
}

/** Forgets the sign-in of a synced connection. Its site, repositories and synced data stay. */
export async function disconnect(source: unknown): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  if (source !== "jira" && source !== "github") return fail("Unknown connection.");
  if (source === "jira") setSecret("jiraToken", null);
  else {
    setSecret("githubToken", null);
    // The CLI needs no token, so GitHub would stay connected through it.
    saveSettings({ githubAuth: "token" });
  }
  return done("Disconnected.");
}

export async function removeToken(source: unknown): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  if (source !== "jira" && source !== "github") return fail("Unknown connection.");
  setSecret(source === "jira" ? "jiraToken" : "githubToken", null);
  return done("Token removed.");
}

export async function saveStages(page: unknown, form: FormData): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  const stages = ["devStatuses", "reviewStatuses", "doneStatuses", "blockedStatuses"].map((k) =>
    list(text(form, k), /,/),
  );
  // Blocked may be empty: not every team has such a status.
  if (stages.slice(0, 3).some((s) => !s.length)) return fail("Each stage needs at least one status name.");
  if (stages.some((s) => s.length > 30 || s.some((x) => x.length > 80)))
    return fail("That is too many or too long status names.");
  // Same order as the form keys above and the labels in stages.tsx.
  const labels = ["In development", "In review", "Done", "Blocked"];
  const first = new Map<string, { stage: number; name: string }>();
  const cleaned: string[][] = stages.map(() => []);
  for (const [stage, names] of stages.entries()) {
    for (const name of names) {
      const key = name.toLowerCase();
      const seen = first.get(key);
      if (!seen) {
        first.set(key, { stage, name });
        cleaned[stage]?.push(name);
      } else if (seen.stage !== stage) {
        return fail(
          `'${seen.name}' is listed under both ${labels[seen.stage]} and ${labels[stage]}. A status can belong to one stage only.`,
        );
      }
    }
  }
  saveSettings({
    devStatuses: cleaned[0],
    reviewStatuses: cleaned[1],
    doneStatuses: cleaned[2],
    blockedStatuses: cleaned[3],
  });
  return done("Workflow stages saved.");
}

export async function saveWorkWeek(page: unknown, form: FormData): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  const raw = form instanceof FormData ? form.getAll("day") : [];
  if (!raw.every((d) => typeof d === "string" && /^[0-6]$/.test(d))) return fail("Choose days of the week.");
  const workWeek = [...new Set(raw.map(Number))].sort((a, b) => a - b);
  if (!workWeek.length) return fail("Choose at least one working day.");
  saveSettings({ workWeek });
  return done("Working week saved.");
}

/** An unticked box sends nothing, so a missing field means off. */
export async function saveHebrewHolidays(page: unknown, form: FormData): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!(form instanceof FormData)) return fail("Choose whether to show Hebrew holidays.");
  const value = form.get("hebrewHolidays");
  if (value !== null && value !== "on") return fail("Choose whether to show Hebrew holidays.");
  saveSettings({ hebrewHolidays: value === "on" });
  return done("Hebrew holidays saved.");
}

/** Which model writes the words of a transcript. Anything else is refused and the old choice stays. */
export async function saveWordsModel(page: unknown, value: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (value !== "fast" && value !== "accurate") return fail("Choose the fast or the most accurate words model.");
  saveSettings({ wordsModel: value });
  return done("Saved.");
}

/** Whether the words are written while a meeting is recorded, or only after the recording. Anything else is refused. */
export async function saveLiveWords(page: unknown, value: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (value !== "live" && value !== "after") return fail("Choose when the words are written.");
  saveSettings({ liveWords: value });
  return done("Saved.");
}

/** How Jira tasks are drafted. */
export async function saveTaskSettings(page: unknown, form: FormData): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (getMode() === "demo") return fail(DEMO);
  const lines = (name: string) => text(form, name).replace(/\r\n?/g, "\n");
  const taskHow = lines("how");
  const taskTitle = text(form, "title");
  const taskBody = lines("body");
  const taskProject = text(form, "project").toUpperCase();
  const taskType = text(form, "type");
  const taskLang = text(form, "lang");
  if (taskHow.length > 2000) return fail("Keep the instructions under 2000 characters.");
  if (!taskTitle || taskTitle.length > 255 || /[\r\n]/.test(taskTitle))
    return fail("Give a title of up to 255 characters, such as {title}.");
  if (taskBody.length > 5000) return fail("Keep the description under 5000 characters.");
  if (taskProject && !getSettings().jiraProjects.some((p) => p.toUpperCase() === taskProject))
    return fail("Choose a project from the list.");
  if (!taskType || taskType.length > 80) return fail("Give an issue type, such as Task.");
  if (taskLang !== "meeting" && taskLang !== "he" && taskLang !== "en") return fail("Choose a language.");
  saveSettings({ taskHow, taskTitle, taskBody, taskProject, taskType, taskLang });
  return done("Jira task settings saved.");
}

/** Forgets what was learnt of one person's voice. Their names in meetings stay. */
export async function forgetVoice(page: unknown, memberId: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (typeof memberId !== "number" || !Number.isInteger(memberId) || memberId < 1) return fail("Unknown person.");
  store.forgetVoice(memberId);
  return done("Voice forgotten.");
}

/** Forgets every remembered voice, the unnamed ones too. */
export async function forgetVoices(page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  store.forgetVoices();
  return done("All remembered voices forgotten.");
}

const isGuestId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const NO_GUEST = "That guest is no longer in the list. Reload the page.";

export async function renameGuest(page: unknown, id: unknown, name: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isGuestId(id)) return fail(NO_GUEST);
  if (!store.listGuests().some((g) => g.id === id)) return fail(NO_GUEST);
  const typed = typeof name === "string" ? name.trim() : "";
  if (!typed || typed.length > 80) return fail("Use a name of up to 80 characters.");
  return store.renameGuest(id, typed) ? done("Saved.") : fail("That name is taken.");
}

export async function mergeGuests(page: unknown, fromId: unknown, intoId: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isGuestId(fromId) || !isGuestId(intoId)) return fail(NO_GUEST);
  return store.mergeGuests(fromId, intoId) ? done("Merged.") : fail(NO_GUEST);
}

export async function forgetGuest(page: unknown, id: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isGuestId(id)) return fail(NO_GUEST);
  return store.forgetGuest(id) ? done("Guest forgotten.") : fail(NO_GUEST);
}

export async function addHoliday(page: unknown, form: FormData): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  const day = text(form, "day"),
    name = text(form, "name");
  if (!isDay(day) || day < "2000-01-01" || day > "2100-12-31") return fail("Choose a date.");
  if (!name || name.length > 80) return fail("Give the holiday a name of up to 80 characters.");
  setHoliday(day, name);
  return done("Holiday saved.");
}

export async function removeHoliday(page: unknown, day: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isDay(day)) return fail("Unknown date.");
  setHoliday(day, null);
  return done("Holiday removed.");
}

/** A team word: `id` is the entry being changed, or null for a new one. "Heard as" may be empty: the spelling then serves the summary only. */
export async function saveTeamWord(page: unknown, id: unknown, form: FormData): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  const heard = text(form, "heard"),
    word = text(form, "word");
  const short = (s: string) => s.length <= 60 && !/[\r\n]/.test(s);
  if (!word || !short(word) || !short(heard) || !/[\p{L}\p{N}]/u.test(word))
    return fail("Give the correct spelling: up to 60 characters, with a letter or digit.");
  if (heard === word) return fail("The correct spelling is the same as the word heard.");
  const entry = Number.isInteger(id) && (id as number) > 0 ? (id as number) : null;
  return store.saveTeamWord(entry, heard, word) === null
    ? fail("That word is no longer in the list. Reload the page.")
    : done("Saved.");
}
export async function removeTeamWord(page: unknown, id: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!Number.isInteger(id) || (id as number) < 1) return fail("That word is no longer in the list.");
  return store.removeTeamWord(id as number)
    ? done("Removed.")
    : fail("That word is no longer in the list. Reload the page.");
}

export async function saveHistory(page: unknown, form: FormData): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  const historyDays = Number(text(form, "historyDays"));
  if (![30, 60, 90, 180].includes(historyDays)) return fail("Choose 30, 60, 90 or 180 days.");
  saveSettings({ historyDays });
  return done("History window saved.");
}
