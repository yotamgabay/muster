import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { freshness } from "@/lib/freshness";

const mocks = vi.hoisted(() => ({ fetchJira: vi.fn(), fetchGithub: vi.fn(), checkGithub: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/sync/jira", () => ({ fetchJira: mocks.fetchJira }));
vi.mock("@/lib/sync/github", () => ({
  fetchGithub: mocks.fetchGithub,
  checkGithub: mocks.checkGithub,
  githubNet: () => ({}),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-sync-route-"));
let db: typeof import("@/lib/db");
let route: typeof import("@/app/api/sync/route");
let settings: typeof import("@/app/settings/actions");
let SyncError: typeof import("@/lib/sync/http").SyncError;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  route = await import("@/app/api/sync/route");
  settings = await import("@/app/settings/actions");
  ({ SyncError } = await import("@/lib/sync/http"));
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.useRealTimers());

const TODAY_0810 = new Date(2026, 2, 5, 8, 10);
const ORIGIN = "http://localhost:4747";

/** Calls POST /api/sync. The Origin is this computer's unless `origin` says otherwise; `null` sends none. */
async function sync(source: unknown, origin: string | null = ORIGIN) {
  const headers = new Headers({ host: "localhost:4747" });
  if (origin !== null) headers.set("origin", origin);
  const res = await route.POST(
    new Request("http://localhost:4747/api/sync", { method: "POST", headers, body: JSON.stringify({ source }) }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("POST /api/sync", () => {
  const jiraOk = { issues: [], transitions: [], sprints: [], users: [] };
  const githubOk = { pulls: [], users: [] };
  const connectJira = () => {
    db.saveSettings({ jiraSite: "acme.atlassian.net", jiraEmail: "lead@acme.com", jiraProjects: ["ORB"] });
    db.setSecret("jiraToken", "token-12345678");
  };
  const connectGithub = () =>
    db.saveSettings({ githubHost: "github.com", githubAuth: "cli", githubRepos: ["acme/web"] });
  const now = () => freshness(db.connectedSources(), db.lastSyncs(), db.lastGoodSyncs(), new Date());
  const runs = () => (db.db("live").prepare("SELECT COUNT(*) AS n FROM sync_run").get() as { n: number }).n;

  beforeEach(() => {
    db.db("live").exec("DELETE FROM sync_run; DELETE FROM setting; DELETE FROM secret;");
    mocks.fetchJira.mockReset();
    mocks.fetchJira.mockResolvedValue(jiraOk);
    mocks.fetchGithub.mockReset();
    mocks.fetchGithub.mockResolvedValue(githubOk);
  });

  it("syncs both services with one request and records one run for each", async () => {
    connectJira();
    connectGithub();
    expect((await sync("all")).body).toEqual({ ok: true, message: "Synced." });
    expect(mocks.fetchJira).toHaveBeenCalledTimes(1);
    expect(mocks.fetchGithub).toHaveBeenCalledTimes(1);
    expect(runs()).toBe(2);
    expect(
      db
        .lastSyncs()
        .map((r) => r.source)
        .sort(),
    ).toEqual(["github", "jira"]);
  });

  it("syncs only the named service", async () => {
    connectJira();
    connectGithub();
    expect((await sync("github")).body).toMatchObject({ ok: true });
    expect(mocks.fetchJira).not.toHaveBeenCalled();
    expect(mocks.fetchGithub).toHaveBeenCalledTimes(1);
  });

  it("shows the new time after a successful sync", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    connectJira();
    connectGithub();
    expect(now()?.updated).toBe("Not synced yet");
    vi.setSystemTime(TODAY_0810);
    await sync("all");
    expect(now()).toEqual({ updated: "Updated today at 08:10", failed: null });
  });

  it("saves the working service when the other fails, and names only the failed one", async () => {
    connectJira();
    connectGithub();
    mocks.fetchGithub.mockRejectedValue(new SyncError("No access."));
    expect((await sync("all")).body).toEqual({ ok: false, message: "GitHub sync failed." });
    expect(db.lastSyncs().find((r) => r.source === "jira")?.ok).toBe(true);
    expect(db.lastSyncs().find((r) => r.source === "github")?.ok).toBe(false);
  });

  it("keeps the last good time after a failed sync", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    connectJira();
    connectGithub();
    vi.setSystemTime(TODAY_0810);
    await sync("all");
    vi.setSystemTime(new Date(2026, 2, 5, 10, 0));
    mocks.fetchGithub.mockRejectedValue(new SyncError("No access."));
    await sync("all");
    expect(now()).toEqual({ updated: "Updated today at 08:10", failed: "GitHub sync failed." });
  });

  it("refuses with nothing connected and records nothing", async () => {
    expect((await sync("all")).body).toEqual({
      ok: false,
      message: "Connect Jira or GitHub in Settings first.",
    });
    expect(mocks.fetchJira).not.toHaveBeenCalled();
    expect(mocks.fetchGithub).not.toHaveBeenCalled();
    expect(runs()).toBe(0);
  });

  it("refuses in the sample team without calling out", async () => {
    connectJira();
    connectGithub();
    db.setMode("demo");
    const result = await sync("all");
    db.setMode("live");
    expect(result.body).toMatchObject({ ok: false, message: expect.stringMatching(/sample team/) });
    expect(mocks.fetchJira).not.toHaveBeenCalled();
    expect(mocks.fetchGithub).not.toHaveBeenCalled();
    expect(runs()).toBe(0);
  });

  it("syncs only the one service that is connected", async () => {
    connectJira();
    expect((await sync("all")).body).toEqual({ ok: true, message: "Synced." });
    expect(mocks.fetchJira).toHaveBeenCalledTimes(1);
    expect(mocks.fetchGithub).not.toHaveBeenCalled();
    expect(db.lastSyncs().map((r) => r.source)).toEqual(["jira"]);
  });

  it("refuses a wrong or missing Origin with 403, before anything else", async () => {
    connectJira();
    connectGithub();
    expect(await sync("all", "http://evil.example:4747")).toEqual({
      status: 403,
      body: { message: "Not allowed." },
    });
    expect(await sync("all", "null")).toMatchObject({ status: 403 });
    expect(await sync("all", null)).toMatchObject({ status: 403 });
    expect(mocks.fetchJira).not.toHaveBeenCalled();
    expect(mocks.fetchGithub).not.toHaveBeenCalled();
    expect(runs()).toBe(0);
  });

  it("refuses a source that is not jira, github or all", async () => {
    connectJira();
    const result = await sync("everything");
    expect(result.body).toEqual({ ok: false, message: "Unknown connection." });
    expect(mocks.fetchJira).not.toHaveBeenCalled();
    expect(runs()).toBe(0);
  });

  it("lets a save through while a sync waits, and stores nothing from a sync whose settings changed", async () => {
    connectJira();
    let answer!: (data: typeof jiraOk) => void;
    mocks.fetchJira.mockReturnValueOnce(
      new Promise<typeof jiraOk>((resolve) => {
        answer = resolve;
      }),
    );
    const pending = sync("jira");
    await vi.waitFor(() => expect(mocks.fetchJira).toHaveBeenCalledTimes(1));
    // The save is made while the sync is still waiting for Jira.
    db.saveSettings({ jiraProjects: ["WEB"] });
    answer(jiraOk);
    expect((await pending).body).toMatchObject({ ok: false, message: expect.stringMatching(/settings changed/) });
    expect(db.getSettings().jiraProjects).toEqual(["WEB"]);
    expect(db.lastGoodSyncs().map((r) => r.source)).not.toContain("jira");
  });
});

describe("the sync is a route, not a server action", () => {
  it("exports neither syncNow nor syncConnected from the settings actions", () => {
    expect(settings).not.toHaveProperty("syncNow");
    expect(settings).not.toHaveProperty("syncConnected");
  });
});
