import { getMode, getSecret, getSettings, recordSync, saveGithub, saveJira } from "../db";
import type { SyncRun } from "../types";
import { fetchGithub, githubNet } from "./github";
import { SyncError } from "./http";
import { fetchJira } from "./jira";

type Result = { ok: boolean; message: string };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const running = new Map<SyncRun["source"], Promise<Result>>();

/** A second click while a sync is running waits for the first one instead of starting another. */
function once(source: SyncRun["source"], job: () => Promise<string>): Promise<Result> {
  let p = running.get(source);
  if (!p) {
    p = run(source, job).finally(() => running.delete(source));
    running.set(source, p);
  }
  return p;
}

async function run(source: SyncRun["source"], job: () => Promise<string>): Promise<Result> {
  // Nothing was attempted, so there is no run to record.
  if (getMode() === "demo")
    return {
      ok: false,
      message: "Sync is off while you are looking at the sample team. Switch to your own data first.",
    };
  let result: Result;
  try {
    result = { ok: true, message: await job() };
  } catch (e) {
    // Only our own messages are shown: other errors could quote request headers.
    result = {
      ok: false,
      message: e instanceof SyncError ? e.message : "The sync failed unexpectedly. Nothing was saved.",
    };
  }
  recordSync(source, result.ok, result.message);
  return result;
}

/** The mode can change while we wait for the network; real data must never land in the sample file. */
function assertStillLive() {
  if (getMode() !== "live") throw new SyncError("Switched to the sample team during the sync, so nothing was saved.");
}

/** Runs one source, stores the result, records a sync_run. A failed sync does not throw: failures come back as { ok: false, message }. */
export async function syncJira(): Promise<Result> {
  return once("jira", async () => {
    const s = getSettings();
    const data = await fetchJira(
      {
        site: s.jiraSite,
        email: s.jiraEmail,
        token: getSecret("jiraToken") ?? "",
        projects: s.jiraProjects,
        boardId: s.jiraBoardId,
        historyDays: s.historyDays,
      },
      { fetch },
    );
    assertStillLive();
    saveJira(data);
    return `Synced ${count(data.issues.length, "ticket")}, ${count(data.transitions.length, "status change")} and ${count(data.sprints.length, "sprint")}.`;
  });
}

export async function syncGithub(): Promise<Result> {
  return once("github", async () => {
    const s = getSettings();
    const data = await fetchGithub(
      {
        host: s.githubHost,
        auth: s.githubAuth,
        token: s.githubAuth === "token" ? (getSecret("githubToken") ?? "") : "",
        repos: s.githubRepos,
        jiraProjects: s.jiraProjects,
        historyDays: s.historyDays,
      },
      githubNet(s.githubHost, s.githubAuth),
    );
    assertStillLive();
    saveGithub(data);
    const unread =
      data.unread > 0 ? ` Review activity could not be read for ${count(data.unread, "pull request")}.` : "";
    return `Synced ${count(data.pulls.length, "pull request")} from ${count(s.githubRepos.length, "repository", "repositories")}.${unread}`;
  });
}
