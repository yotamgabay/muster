import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fetchGithub, findIssueKey, firstReviewAt, type RawPull } from "../src/lib/sync/github";
import { buildJql, currentSprint, fetchJira, findFields, toTransitions, type JiraConfig } from "../src/lib/sync/jira";
import { normalizeJiraSite, normalizeRepo } from "../src/lib/sync/validate";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
/** A fetch that answers from a handler and records what was asked. */
function fake(handler: (url: URL, body: any) => Response) {
  const calls: { url: URL; body: any; init: RequestInit }[] = [];
  const fetch = (async (input: any, init: RequestInit = {}) => {
    const url = new URL(String(input)), body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body, init });
    return handler(url, body);
  }) as typeof globalThis.fetch;
  return { calls, net: { fetch, sleep: async () => {} } };
}

const cfg: JiraConfig = { site: "acme.atlassian.net", email: "lead@acme.com", token: "secret-token-123", projects: ["ORB"], boardId: 7, historyDays: 90 };
const FIELDS = [
  { id: "cf_1", name: "Story point estimate" },
  { id: "cf_2", name: "Sprint", schema: { custom: "com.pyxis.greenhopper.jira:gh-sprint" } },
];
const issue = (id: string, type = "Story") => ({
  id, key: `ORB-${id}`,
  fields: {
    summary: "Thing", issuetype: { name: type }, status: { name: "Done", statusCategory: { key: "done" } },
    assignee: { accountId: "a1", displayName: "Ann", accountType: "atlassian" },
    created: "2026-01-05T10:00:00.000+0200", resolutiondate: null, cf_1: 3,
    cf_2: [{ id: 1, name: "S1", state: "closed", endDate: "2026-01-10T00:00:00.000Z" }, { id: 2, name: "S2", state: "active" }],
  },
});
const history = (created: string | number, from: string, to: string) => ({ created, items: [{ field: "status", fieldId: "status", fromString: from, toString: to }] });

function jira(bulk: boolean) {
  return fake((url, body) => {
    const p = url.pathname;
    if (p.endsWith("/myself")) return json({});
    if (p.endsWith("/field")) return json(FIELDS);
    if (p.endsWith("/search/jql"))
      return body.nextPageToken ? json({ issues: [issue("2"), issue("3", "Epic")], isLast: true }) : json({ issues: [issue("1")], nextPageToken: "t2" });
    if (p.endsWith("/changelog/bulkfetch")) {
      if (!bulk) return json({}, 404);
      return body.nextPageToken
        ? json({ issueChangeLogs: [{ issueId: "1", changeHistories: [history(1767700000, "In Progress", "Done")] }] })
        : json({ issueChangeLogs: [{ issueId: "1", changeHistories: [history("2026-01-05T12:00:00.000+0200", "To Do", "In Progress")] }], nextPageToken: "c2" });
    }
    if (p.endsWith("/changelog"))
      return url.searchParams.get("startAt") === "0"
        ? json({ values: [history("2026-01-05T12:00:00.000Z", "To Do", "In Progress")], isLast: false })
        : json({ values: [history("2026-01-06T12:00:00.000Z", "In Progress", "Done")], isLast: true });
    if (p.includes("/board/7/sprint"))
      return url.searchParams.get("startAt") === "0"
        ? json({ values: [{ id: 1, name: "S1", state: "closed" }], isLast: false })
        : json({ values: [{ id: 2, name: "S2", state: "active" }], isLast: true });
    if (p.endsWith("/multiProjectSearch"))
      return json(url.searchParams.get("startAt") === "0" ? [{ accountId: "b2", displayName: "Bo" }, { accountId: "x", accountType: "app" }] : []);
    return json({}, 500);
  });
}

describe("jira", () => {
  it("accepts only https Jira Cloud sites", () => {
    expect(normalizeJiraSite("https://Acme.atlassian.net/jira/software")).toBe("acme.atlassian.net");
    expect(normalizeJiraSite("acme.jira.com")).toBe("acme.jira.com");
    for (const bad of ["http://acme.atlassian.net", "evil.com", "acme.atlassian.net.evil.com", "evil.com/acme.atlassian.net", "a@evil.com", "acme.atlassian.net@evil.com", "acme.atlassian.net:8443", "evil.com\\.atlassian.net", ""])
      expect(normalizeJiraSite(bad), bad).toBeNull();
  });

  it("builds a bounded query and refuses bad keys", () => {
    expect(buildJql(["orb"], 90, true)).toBe('project in ("ORB") AND (updated >= -90d OR sprint in openSprints() OR sprint in futureSprints()) ORDER BY updated DESC');
    expect(buildJql(["ORB"], 30, false)).not.toContain("sprint");
    expect(() => buildJql(['A") OR project is not EMPTY'], 90, false)).toThrow();
    expect(() => buildJql([], 90, false)).toThrow();
  });

  it("finds fields and picks the sprint", () => {
    expect(findFields(FIELDS)).toEqual({ points: ["cf_1"], sprint: "cf_2" });
    const s = (id: number, state: "active" | "future" | "closed", at: string) => ({ id, name: "", state, startAt: at, endAt: at });
    expect(currentSprint([s(1, "closed", "a"), s(2, "future", "c"), s(3, "future", "b")])?.id).toBe(3);
    expect(currentSprint([s(1, "closed", "b"), s(2, "closed", "a")])?.id).toBe(1);
  });

  it("keeps status changes only", () => {
    const t = toTransitions("ORB-1", [{ created: "2026-01-05T12:00:00.000+0200", items: [{ field: "assignee", toString: "Ann" }, { field: "status" }] }, history("2026-01-05T12:00:00.000+0200", "A", "B")]);
    expect(t).toEqual([{ issueKey: "ORB-1", at: "2026-01-05T10:00:00.000Z", from: "A", to: "B" }]);
  });

  it("pages search, history, sprints and maps issues", async () => {
    const { net, calls } = jira(true);
    const d = await fetchJira(cfg, net);
    expect(d.issues.map((i) => i.key)).toEqual(["ORB-1", "ORB-2"]);
    expect(d.issues[0]).toMatchObject({ points: 3, sprintId: 2, assigneeId: "a1", statusCategory: "done", createdAt: "2026-01-05T08:00:00.000Z", url: "https://acme.atlassian.net/browse/ORB-1" });
    expect(d.transitions.map((t) => t.to)).toEqual(["In Progress", "Done"]);
    expect(d.sprints.map((s) => s.id)).toEqual([1, 2]);
    expect(d.users.map((u) => u.id).sort()).toEqual(["a1", "b2"]);
    expect(calls.every((c) => c.url.host === "acme.atlassian.net" && c.init.redirect === "error")).toBe(true);
  });

  it("falls back to per-issue history paging", async () => {
    const d = await fetchJira(cfg, jira(false).net);
    expect(d.transitions.filter((t) => t.issueKey === "ORB-2")).toHaveLength(2);
  });

  it("retries 429 and 5xx, then succeeds", async () => {
    const inner = jira(true);
    let n = 0;
    const waits: number[] = [];
    const net = {
      fetch: (async (i: any, o: any) => (n++ === 0 ? json({}, 429, { "retry-after": "2" }) : n === 2 ? json({}, 503) : inner.net.fetch(i, o))) as typeof fetch,
      sleep: async (ms: number) => { waits.push(ms); },
    };
    await fetchJira(cfg, net);
    expect(waits).toEqual([2000, 1000]);
  });

  it("explains a 401 without the token, and never calls a foreign host", async () => {
    const { net, calls } = fake(() => json({ errorMessages: ["secret-token-123"] }, 401));
    const e = await fetchJira(cfg, net).catch((x: Error) => x);
    expect((e as Error).message).toMatch(/rejected the token/);
    expect((e as Error).message).not.toContain("secret");
    expect(calls).toHaveLength(1);
    await expect(fetchJira({ ...cfg, site: "evil.com" }, net)).rejects.toThrow(/atlassian\.net/);
    expect(calls).toHaveLength(1);
  });
});

const review = (login: string, submittedAt: string | null, state = "APPROVED", type = "User") => ({ submittedAt, state, author: { login, __typename: type } });
const pull = (n: number, over: Partial<RawPull> = {}): RawPull => ({
  id: `PR_${n}`, number: n, title: "Change", body: "", url: `https://github.com/acme/web/pull/${n}`, headRefName: `feature/orb-${n}-x`,
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-20T00:00:00Z", mergedAt: null, closedAt: null, additions: 1, deletions: 2,
  author: { login: "ann", __typename: "User" }, reviews: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }, ...over,
});
const gh = { token: "ghp_secret123", repos: ["acme/web"], jiraProjects: ["ORB"], historyDays: 90 };
const NOW = new Date("2026-12-25T00:00:00Z");

describe("github", () => {
  it("links issue keys from branch, then title, then body", () => {
    expect(findIssueKey(["orb-12_fix", "ORB-13"], ["ORB"])).toBe("ORB-12");
    expect(findIssueKey(["main", "ORB-13: thing", "ORB-14"], ["ORB"])).toBe("ORB-13");
    expect(findIssueKey(["x", "bump utf-8", "closes ORB-14"], ["ORB"])).toBe("ORB-14");
    expect(findIssueKey(["ABC-1"], ["ORB"])).toBeNull();
    expect(findIssueKey(["node-20", "see ABC-1"], [])).toBe("ABC-1");
  });

  it("takes the first submitted review by another person", () => {
    expect(firstReviewAt("ann", [
      review("Ann", "2026-01-01T00:00:00Z", "COMMENTED"), review("bo", null, "PENDING"), review("ci", "2026-01-02T00:00:00Z", "COMMENTED", "Bot"),
      review("cy", "2026-01-05T00:00:00Z"), review("bo", "2026-01-04T00:00:00Z", "CHANGES_REQUESTED"),
    ])).toBe("2026-01-04T00:00:00.000Z");
  });

  it("pages until the history window ends, skips bots and follows review pages", async () => {
    const { net, calls } = fake((_u, body) => {
      if (body.query.includes("node(id")) return json({ data: { node: { reviews: { pageInfo: { hasNextPage: false }, nodes: [review("bo", "2026-12-03T00:00:00Z")] } } } });
      const nodes = body.variables.cursor
        ? [pull(3), pull(4, { updatedAt: "2026-01-01T00:00:00Z" })]
        : [pull(1, { reviews: { pageInfo: { hasNextPage: true, endCursor: "r" }, nodes: [review("ann", "2026-12-02T00:00:00Z")] } }), pull(2, { author: { login: "dependabot", __typename: "Bot" } })];
      return json({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: true, endCursor: "p2" }, nodes } } } });
    });
    const d = await fetchGithub(gh, net, NOW);
    expect(d.pulls.map((p) => p.number)).toEqual([1, 3]);
    expect(d.pulls[0]).toMatchObject({ id: "acme/web#1", issueKey: "ORB-1", firstReviewAt: "2026-12-03T00:00:00.000Z" });
    expect(d.users).toEqual([{ source: "github", id: "ann", name: "ann" }]);
    expect(calls).toHaveLength(3);
  });

  it("names the repository when it cannot be read, and hides the token on 401", async () => {
    await expect(fetchGithub(gh, fake(() => json({ data: { repository: null }, errors: [{ type: "NOT_FOUND" }] })).net, NOW)).rejects.toThrow(/acme\/web/);
    const e = (await fetchGithub(gh, fake(() => json({}, 401)).net, NOW).catch((x: Error) => x)) as Error;
    expect(e.message).toMatch(/rejected the token/);
    expect(e.message).not.toContain("ghp_");
    expect(normalizeRepo("https://github.com/acme/web.git")).toBe("acme/web");
    expect(normalizeRepo("acme/..")).toBeNull();
  });
});

describe("sync runs", () => {
  let sync: typeof import("../src/lib/sync");
  let db: typeof import("../src/lib/db");
  beforeAll(async () => {
    process.env.MUSTER_DATA_DIR = mkdtempSync(join(tmpdir(), "muster-"));
    db = await import("../src/lib/db");
    sync = await import("../src/lib/sync");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("refuses in demo mode without calling out", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    expect(await sync.syncJira()).toMatchObject({ ok: false, message: expect.stringMatching(/sample team/) });
    expect(spy).not.toHaveBeenCalled();
  });

  it("saves a result and records failures", async () => {
    db.setMode("live");
    db.saveSettings({ githubRepos: ["acme/web"] });
    db.setSecret("githubToken", gh.token);
    vi.stubGlobal("fetch", fake(() => json({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull(1, { updatedAt: new Date().toISOString() })] } } } })).net.fetch);
    expect(await sync.syncGithub()).toEqual({ ok: true, message: "Synced 1 pull request from 1 repository." });
    expect(db.loadSnapshot().pulls).toHaveLength(1);
    vi.stubGlobal("fetch", fake(() => json({}, 401)).net.fetch);
    expect((await sync.syncGithub()).ok).toBe(false);
    expect(db.lastSyncs()[0]).toMatchObject({ source: "github", ok: false });
  });

  it("saves nothing if the mode changes mid-sync", async () => {
    db.setMode("live");
    vi.stubGlobal("fetch", (async () => {
      db.setMode("demo");
      return json({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } } } });
    }) as typeof fetch);
    expect((await sync.syncGithub()).message).toMatch(/nothing was saved/);
  });
});
