import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { freshness, syncFailed } from "@/lib/freshness";
import type { SyncRun } from "@/lib/types";

const dir = mkdtempSync(join(tmpdir(), "muster-freshness-"));
let db: typeof import("@/lib/db");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.useRealTimers());

const NOW = new Date(2026, 2, 5, 12, 0);
const run = (source: SyncRun["source"], finishedAt: Date, ok = true): SyncRun => ({
  id: 1,
  source,
  finishedAt: finishedAt.toISOString(),
  ok,
  message: "",
});
const jiraAt = (d: Date) => run("jira", d);
const githubAt = (d: Date) => run("github", d);
const TODAY_0810 = new Date(2026, 2, 5, 8, 10);
const YESTERDAY_1745 = new Date(2026, 2, 4, 17, 45);

describe("freshness", () => {
  it("says today, yesterday and older days in local time", () => {
    const good = [jiraAt(TODAY_0810)];
    expect(freshness(["jira"], good, good, NOW)).toEqual({ updated: "Updated today at 08:10", failed: null });
    const yesterday = [jiraAt(YESTERDAY_1745)];
    expect(freshness(["jira"], yesterday, yesterday, NOW)?.updated).toBe("Updated yesterday at 17:45");
    const older = [jiraAt(new Date(2026, 1, 27, 8, 10))];
    expect(freshness(["jira"], older, older, NOW)?.updated).toBe("Updated on 27 Feb at 08:10");
  });

  it("adds the year when it is not this year", () => {
    const old = [jiraAt(new Date(2025, 2, 3, 8, 10))];
    expect(freshness(["jira"], old, old, NOW)?.updated).toBe("Updated on 3 Mar 2025 at 08:10");
  });

  it("uses the older of two good times", () => {
    const good = [jiraAt(TODAY_0810), githubAt(YESTERDAY_1745)];
    expect(freshness(["jira", "github"], good, good, NOW)?.updated).toBe("Updated yesterday at 17:45");
  });

  it("keeps the last good time when a sync fails", () => {
    const last = [jiraAt(TODAY_0810), githubAt(new Date(2026, 2, 5, 9, 0))];
    last[1] = { ...last[1]!, ok: false };
    const good = [jiraAt(TODAY_0810), githubAt(YESTERDAY_1745)];
    expect(freshness(["jira", "github"], last, good, NOW)).toEqual({
      updated: "Updated yesterday at 17:45",
      failed: "GitHub sync failed.",
    });
  });

  it("names both services when both failed", () => {
    const good = [jiraAt(TODAY_0810), githubAt(YESTERDAY_1745)];
    const last = good.map((r) => ({ ...r, ok: false }));
    expect(freshness(["jira", "github"], last, good, NOW)).toEqual({
      updated: "Updated yesterday at 17:45",
      failed: "Jira and GitHub sync failed.",
    });
    expect(syncFailed(["jira", "github"])).toBe("Jira and GitHub sync failed.");
  });

  it("says not synced yet when nothing has ever synced", () => {
    expect(freshness(["jira", "github"], [], [], NOW)).toEqual({ updated: "Not synced yet", failed: null });
  });

  it("names the one of two that has never synced", () => {
    const good = [jiraAt(TODAY_0810)];
    expect(freshness(["jira", "github"], good, good, NOW)?.updated).toBe(
      "Jira updated today at 08:10, GitHub not synced yet",
    );
  });

  it("ignores a failed run of a source that is not connected", () => {
    const last = [githubAt(TODAY_0810)];
    last[0] = { ...last[0]!, ok: false };
    expect(freshness(["jira"], last, [], NOW)).toEqual({ updated: "Not synced yet", failed: null });
  });

  it("is hidden when nothing is connected", () => {
    expect(freshness([], [], [], NOW)).toBeNull();
  });
});

describe("connectedSources", () => {
  beforeEach(() => {
    db.db("live").exec("DELETE FROM sync_run; DELETE FROM setting; DELETE FROM secret;");
  });

  const connectJira = () =>
    db.saveSettings({ jiraSite: "acme.atlassian.net", jiraEmail: "lead@acme.com", jiraProjects: ["ORB"] });
  const connectGithub = (auth: "cli" | "token" = "cli") =>
    db.saveSettings({ githubHost: "github.com", githubAuth: auth, githubRepos: ["acme/web"] });

  it("connects nothing in the sample team", () => {
    connectJira();
    db.setSecret("jiraToken", "token-12345678");
    connectGithub();
    db.setMode("demo");
    expect(db.connectedSources()).toEqual([]);
    db.setMode("live");
    expect(db.connectedSources()).toEqual(["jira", "github"]);
  });

  it("needs the Jira token", () => {
    connectJira();
    expect(db.connectedSources()).toEqual([]);
    db.setSecret("jiraToken", "token-12345678");
    expect(db.connectedSources()).toEqual(["jira"]);
  });

  it("needs no token for GitHub through the CLI, but does with a token", () => {
    connectGithub("cli");
    expect(db.connectedSources()).toEqual(["github"]);
    connectGithub("token");
    expect(db.connectedSources()).toEqual([]);
    db.setSecret("githubToken", "ghp_12345678");
    expect(db.connectedSources()).toEqual(["github"]);
  });

  it("does not connect GitHub without repositories", () => {
    db.saveSettings({ githubHost: "github.com", githubAuth: "cli", githubRepos: [] });
    expect(db.connectedSources()).toEqual([]);
  });
});

