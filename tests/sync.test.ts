import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  checkGithub,
  fetchGithub,
  findIssueKey,
  firstReviewAt,
  githubNet,
  type RawDetail,
  type RawPull,
  toActivity,
} from "../src/lib/sync/github";
import { request } from "../src/lib/sync/http";
import {
  buildJql,
  closedClean,
  currentSprint,
  fetchJira,
  findFields,
  type JiraConfig,
  type RawHistory,
  type RawIssue,
  toIssue,
  toSprint,
  toTransitions,
} from "../src/lib/sync/jira";
import { githubGraphqlUrl, normalizeGithubHost, normalizeJiraSite, normalizeRepo } from "../src/lib/sync/validate";
import type { Sprint } from "../src/lib/types";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
/** A fetch that answers from a handler and records what was asked. */
interface SentBody {
  nextPageToken?: string;
  query: string;
  variables: { cursor?: string | null; ids?: string[]; owner?: string; name?: string };
}
function fake(handler: (url: URL, body: SentBody) => Response) {
  const calls: { url: URL; body: SentBody; init: RequestInit }[] = [];
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input)),
      body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body, init });
    return handler(url, body);
  }) as typeof globalThis.fetch;
  return { calls, net: { fetch, sleep: async () => {} } };
}

const cfg: JiraConfig = {
  site: "acme.atlassian.net",
  email: "lead@acme.com",
  token: "secret-token-123",
  projects: ["ORB"],
  boardId: 7,
  historyDays: 90,
};
const FIELDS = [
  { id: "cf_1", name: "Story point estimate" },
  { id: "cf_2", name: "Sprint", schema: { custom: "com.pyxis.greenhopper.jira:gh-sprint" } },
];
const issue = (id: string, type = "Story") => ({
  id,
  key: `ORB-${id}`,
  fields: {
    summary: "Thing",
    issuetype: { name: type },
    status: { name: "Done", statusCategory: { key: "done" } },
    assignee: { accountId: "a1", displayName: "Ann", accountType: "atlassian" },
    created: "2026-01-05T10:00:00.000+0200",
    resolutiondate: null,
    cf_1: 3,
    cf_2: [
      { id: 1, name: "S1", state: "closed", endDate: "2026-01-10T00:00:00.000Z" },
      { id: 2, name: "S2", state: "active" },
    ],
  },
});
const history = (created: string | number, from: string, to: string) => ({
  created,
  items: [{ field: "status", fieldId: "status", fromString: from, toString: to }],
});

function jira(bulk: boolean) {
  return fake((url, body) => {
    const p = url.pathname;
    if (p.endsWith("/myself")) return json({});
    if (p.endsWith("/field")) return json(FIELDS);
    if (p.endsWith("/issuetype")) return json([]);
    if (p.endsWith("/search/jql"))
      return body.nextPageToken
        ? json({ issues: [issue("2"), issue("3", "Epic")], isLast: true })
        : json({ issues: [issue("1")], nextPageToken: "t2" });
    if (p.endsWith("/changelog/bulkfetch")) {
      if (!bulk) return json({}, 404);
      return body.nextPageToken
        ? json({ issueChangeLogs: [{ issueId: "1", changeHistories: [history(1767700000, "In Progress", "Done")] }] })
        : json({
            issueChangeLogs: [
              { issueId: "1", changeHistories: [history("2026-01-05T12:00:00.000+0200", "To Do", "In Progress")] },
            ],
            nextPageToken: "c2",
          });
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
      return json(
        url.searchParams.get("startAt") === "0"
          ? [
              { accountId: "b2", displayName: "Bo" },
              { accountId: "x", accountType: "app" },
            ]
          : [],
      );
    return json({}, 500);
  });
}

/** The jira() fake, but with the assignable-users answer replaced by `reply`. */
function assignable(reply: (startAt: number) => Response) {
  const base = jira(true);
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/multiProjectSearch")) return reply(Number(url.searchParams.get("startAt")));
    return base.net.fetch(input, init);
  }) as typeof globalThis.fetch;
  return { fetch, sleep: async () => {} };
}

describe("jira", () => {
  it("accepts only https Jira Cloud sites", () => {
    expect(normalizeJiraSite("https://Acme.atlassian.net/jira/software")).toBe("acme.atlassian.net");
    expect(normalizeJiraSite("acme.jira.com")).toBe("acme.jira.com");
    for (const bad of [
      "http://acme.atlassian.net",
      "evil.com",
      "acme.atlassian.net.evil.com",
      "evil.com/acme.atlassian.net",
      "a@evil.com",
      "acme.atlassian.net@evil.com",
      "acme.atlassian.net:8443",
      "evil.com\\.atlassian.net",
      "",
    ])
      expect(normalizeJiraSite(bad), bad).toBeNull();
  });

  it("builds a bounded query and refuses bad keys", () => {
    expect(buildJql(["orb"], 90, true)).toBe(
      'project in ("ORB") AND (updated >= -90d OR sprint in openSprints() OR sprint in futureSprints()) ORDER BY updated DESC',
    );
    expect(buildJql(["ORB"], 30, false)).not.toContain("sprint");
    expect(() => buildJql(['A") OR project is not EMPTY'], 90, false)).toThrow();
    expect(() => buildJql([], 90, false)).toThrow();
  });

  it("finds fields and picks the sprint", () => {
    expect(findFields(FIELDS)).toEqual({ points: ["cf_1"], sprint: "cf_2" });
    const s = (id: number, state: "active" | "future" | "closed", at: string) => ({
      id,
      name: "",
      state,
      startAt: at,
      endAt: at,
    });
    expect(currentSprint([s(1, "closed", "a"), s(2, "future", "c"), s(3, "future", "b")])?.id).toBe(3);
    expect(currentSprint([s(1, "closed", "b"), s(2, "closed", "a")])?.id).toBe(1);
  });

  it("ranks closed sprints by when they were completed", () => {
    const s = (id: number, endAt: string, completedAt: string | null) => ({
      id,
      name: "",
      state: "closed" as const,
      startAt: null,
      endAt,
      completedAt,
    });
    // Sprint 1 was planned to end last but was closed first.
    expect(currentSprint([s(1, "2026-01-30", "2026-01-12"), s(2, "2026-01-25", "2026-01-25")])?.id).toBe(2);
    // Without a completion date the planned end counts.
    expect(currentSprint([s(1, "2026-01-30", "2026-01-12"), s(2, "2026-01-25", null)])?.id).toBe(2);
    expect(currentSprint([s(1, "2026-01-10", null), s(2, "2026-01-25", "2026-01-25")])?.id).toBe(2);
  });

  it("keeps when a sprint was completed, as well as its planned end", () => {
    const raw = {
      id: 1,
      name: "S1",
      state: "closed",
      startDate: "2026-01-07T00:00:00.000Z",
      endDate: "2026-01-30T00:00:00.000Z",
    };
    expect(toSprint({ ...raw, completeDate: "2026-01-12T09:00:00.000+0000" })).toEqual({
      id: 1,
      name: "S1",
      state: "closed",
      startAt: "2026-01-07T00:00:00.000Z",
      endAt: "2026-01-30T00:00:00.000Z",
      completedAt: "2026-01-12T09:00:00.000Z",
    });
  });

  it("keeps status changes only", () => {
    const t = toTransitions("ORB-1", [
      { created: "2026-01-05T12:00:00.000+0200", items: [{ field: "assignee", toString: "Ann" }, { field: "status" }] },
      history("2026-01-05T12:00:00.000+0200", "A", "B"),
    ]);
    expect(t).toEqual([{ issueKey: "ORB-1", at: "2026-01-05T10:00:00.000Z", from: "A", to: "B" }]);
  });

  it("pages search, history, sprints and maps issues", async () => {
    const { net, calls } = jira(true);
    const d = await fetchJira(cfg, net);
    expect(d.issues.map((i) => i.key)).toEqual(["ORB-1", "ORB-2"]);
    expect(d.issues[0]).toMatchObject({
      points: 3,
      sprintId: 2,
      assigneeId: "a1",
      statusCategory: "done",
      createdAt: "2026-01-05T08:00:00.000Z",
      url: "https://acme.atlassian.net/browse/ORB-1",
    });
    expect(d.transitions.map((t) => t.to)).toEqual(["In Progress", "Done"]);
    expect(d.sprints.map((s) => s.id)).toEqual([1, 2]);
    expect(d.users.map((u) => u.id).sort()).toEqual(["a1", "b2"]);
    expect(calls.every((c) => c.url.host === "acme.atlassian.net" && c.init.redirect === "manual")).toBe(true);
  });

  it("keeps when Jira last changed a ticket, and null when the answer does not say", () => {
    const fields = findFields(FIELDS);
    const updated = { ...issue("1"), fields: { ...issue("1").fields, updated: "2026-01-06T10:00:00.000+0200" } };
    expect(toIssue(updated, fields, "acme.atlassian.net").updatedAt).toBe("2026-01-06T08:00:00.000Z");
    expect(toIssue(issue("1"), fields, "acme.atlassian.net").updatedAt).toBeNull();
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
      fetch: (async (i: string, o: RequestInit) =>
        n++ === 0
          ? json({}, 429, { "retry-after": "2" })
          : n === 2
            ? json({}, 503)
            : inner.net.fetch(i, o)) as typeof fetch,
      sleep: async (ms: number) => {
        waits.push(ms);
      },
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

  it("does not resend a timed-out read", async () => {
    const { net, calls } = fake(() => {
      throw new DOMException("timeout", "TimeoutError");
    });
    await expect(fetchJira(cfg, net)).rejects.toThrow(/Could not reach Jira/);
    expect(calls).toHaveLength(1);
  });

  it("says when a 200 reply is a sign-in page, and does not retry it", async () => {
    const { net, calls } = fake(() => new Response("<html>Sign in</html>", { status: 200 }));
    const e = (await fetchJira(cfg, net).catch((x: Error) => x)) as Error;
    expect(e.message).toMatch(/page instead of data/);
    expect(e.message).toMatch(/address or sign-in/);
    expect(e.message).not.toContain("<html>");
    expect(calls).toHaveLength(1);
  });

  it("says when Jira sends the request somewhere else, once and without following it", async () => {
    const { net, calls } = fake(
      () => new Response(null, { status: 302, headers: { location: "https://sso.example.com/login" } }),
    );
    // Like real fetch: a redirect that is not allowed to be followed is a network error.
    const strict = {
      ...net,
      fetch: (async (input: string, init: RequestInit) => {
        if (init.redirect === "error") throw new TypeError("fetch failed");
        return net.fetch(input, init);
      }) as typeof fetch,
    };
    const e = (await fetchJira(cfg, strict).catch((x: Error) => x)) as Error;
    expect(e.message).toMatch(/sent the request somewhere else/);
    expect(e.message).toMatch(/address or sign-in/);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.init.redirect).toBe("manual");
  });

  it("fails the sync when the assignable list cannot be read in full", async () => {
    await expect(
      fetchJira(
        cfg,
        assignable(() => json({}, 429)),
      ),
    ).rejects.toThrow();
    await expect(
      fetchJira(
        cfg,
        assignable(() => json({}, 500)),
      ),
    ).rejects.toThrow();
    await expect(
      fetchJira(
        cfg,
        assignable(() => json({}, 403, { "retry-after": "3600" })),
      ),
    ).rejects.toThrow(/rate limit/);
    await expect(
      fetchJira(
        cfg,
        assignable((startAt) => (startAt === 0 ? json([{ accountId: "b2", displayName: "Bo" }]) : json({}, 500))),
      ),
    ).rejects.toThrow();
  });

  it("keeps the ticket assignees when the user list is refused", async () => {
    const d = await fetchJira(
      cfg,
      assignable(() => json({}, 403)),
    );
    expect(d.users.map((u) => u.id)).toEqual(["a1"]);
  });

  it("asks for the sprint history as well, and gives every sprint its clean flag", async () => {
    const { net, calls } = jira(true);
    const d = await fetchJira(cfg, net);
    const bulk = calls.find((c) => c.url.pathname.endsWith("/changelog/bulkfetch"));
    expect((bulk!.body as unknown as { fieldIds: string[] }).fieldIds).toEqual(["status", "cf_2"]);
    // Sprint 1 has no completion date, so it cannot be clean; sprint 2 is still open.
    expect(d.sprints.map((s) => s.clean)).toEqual([false, false]);
  });
});

describe("closedClean", () => {
  const fields = findFields(FIELDS);
  const closed = {
    id: 1,
    name: "S1",
    state: "closed" as const,
    startAt: "2026-01-07T00:00:00.000Z",
    endAt: "2026-01-21T00:00:00.000Z",
    completedAt: "2026-01-20T12:00:00.000Z",
  };
  const sprintRef = (id: number) => ({ id, name: `S${id}`, state: id === 1 ? "closed" : "active" });
  const ticket = (
    id: string,
    o: { created?: string; sprints?: number[]; done?: boolean; resolved?: string | null } = {},
  ): RawIssue => ({
    id,
    key: `ORB-${id}`,
    fields: {
      summary: "Thing",
      issuetype: { name: "Story" },
      status:
        o.done === false
          ? { name: "In Progress", statusCategory: { key: "indeterminate" } }
          : { name: "Done", statusCategory: { key: "done" } },
      assignee: null,
      created: o.created ?? "2026-01-05T10:00:00.000Z",
      resolutiondate: o.resolved ?? null,
      cf_2: (o.sprints ?? [1]).map(sprintRef),
    },
  });
  const move = (at: string, from: string, to: string): RawHistory => ({
    created: at,
    items: [{ field: "Sprint", fieldId: "cf_2", from, to }],
  });
  const done = (at: string): RawHistory => ({
    created: at,
    items: [{ field: "status", fieldId: "status", fromString: "In Progress", toString: "Done" }],
  });
  const check = (issues: RawIssue[], histories: [string, RawHistory[]][] = [], sprint: Sprint = closed) =>
    closedClean(sprint, issues, new Map(histories), fields);

  it("is clean when every committed ticket is done by the close", () => {
    expect(check([ticket("1", { resolved: "2026-01-15T00:00:00.000Z" })])).toBe(true);
  });

  it("is clean with a ticket added mid-sprint that was done", () => {
    const added = ticket("2", { created: "2026-01-10T08:00:00.000Z", resolved: "2026-01-14T00:00:00.000Z" });
    const hist: [string, RawHistory[]][] = [["2", [move("2026-01-10T09:00:00.000Z", "", "1")]]];
    expect(check([ticket("1", { resolved: "2026-01-15T00:00:00.000Z" }), added], hist)).toBe(true);
  });

  it("is clean when a ticket added mid-sprint was removed again and the rest are done", () => {
    const gone = ticket("3", { created: "2026-01-09T08:00:00.000Z", sprints: [], done: false });
    const hist: [string, RawHistory[]][] = [
      ["3", [move("2026-01-09T10:00:00.000Z", "", "1"), move("2026-01-10T10:00:00.000Z", "1", "")]],
    ];
    expect(check([ticket("1", { resolved: "2026-01-15T00:00:00.000Z" }), gone], hist)).toBe(true);
  });

  it("is not clean when unfinished work was carried to the next sprint", () => {
    const carried = ticket("4", { sprints: [2], done: false });
    expect(check([carried], [["4", [move("2026-01-19T00:00:00.000Z", "1", "2")]]])).toBe(false);
  });

  it("is not clean when unfinished work went back to the backlog", () => {
    const backlog = ticket("5", { sprints: [], done: false });
    expect(check([backlog], [["5", [move("2026-01-19T00:00:00.000Z", "1", "")]]])).toBe(false);
  });

  it("is not clean when a ticket was removed mid-sprint, even if it was done", () => {
    const removed = ticket("6", { sprints: [], resolved: "2026-01-12T00:00:00.000Z" });
    expect(check([removed], [["6", [move("2026-01-10T00:00:00.000Z", "1", "")]]])).toBe(false);
  });

  it("is not clean when a ticket was done after the close", () => {
    expect(check([ticket("7", { resolved: "2026-01-21T09:00:00.000Z" })])).toBe(false);
    const late = ticket("8", { resolved: null });
    expect(check([late], [["8", [done("2026-01-21T09:00:00.000Z")]]])).toBe(false);
  });

  it("is not clean with an unfinished ticket still in the sprint", () => {
    expect(check([ticket("9", { done: false })])).toBe(false);
  });

  it("is not clean when nothing was committed, or when a date is missing", () => {
    expect(check([])).toBe(false);
    expect(check([ticket("1")], [], { ...closed, completedAt: null })).toBe(false);
    expect(check([ticket("1")], [], { ...closed, startAt: null })).toBe(false);
  });

  it("is never clean for a sprint that is not closed", () => {
    expect(check([ticket("1")], [], { ...closed, state: "active" })).toBe(false);
  });
});

const review = (login: string, submittedAt: string | null, state = "APPROVED", type = "User") => ({
  submittedAt,
  state,
  author: { login, __typename: type },
});
const pull = (n: number, over: Partial<RawPull> = {}): RawPull => ({
  id: `PR_${n}`,
  number: n,
  title: "Change",
  body: "",
  url: `https://github.com/acme/web/pull/${n}`,
  headRefName: `feature/orb-${n}-x`,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-20T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  additions: 1,
  deletions: 2,
  isDraft: false,
  author: { login: "ann", __typename: "User" },
  reviews: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
  ...over,
});
const gh = {
  host: "github.com",
  auth: "token" as const,
  token: "ghp_secret123",
  repos: ["acme/web"],
  jiraProjects: ["ORB"],
  historyDays: 90,
};
const NOW = new Date("2026-12-25T00:00:00Z");

/** A connection as GitHub answers it; `more` says whether a next page exists. */
const conn = <T>(nodes: T[], more = false) => ({
  pageInfo: { hasNextPage: more, endCursor: more ? "next" : null },
  nodes,
});
const user = (login: string) => ({ __typename: "User", login });
const comment = (login: string, at: string) => ({ author: user(login), createdAt: at });
const commitNode = (at: string, rollup: unknown = null) => ({
  commit: { committedDate: at, statusCheckRollup: rollup },
});
/** One pull request's details as the activity query answers them; empty unless given. */
const detail = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  timelineItems: conn([]),
  comments: conn([]),
  reviewThreads: conn([]),
  commits: conn([]),
  ...over,
});

describe("github", () => {
  it("links issue keys from branch, then title, then body", () => {
    expect(findIssueKey(["orb-12_fix", "ORB-13"], ["ORB"])).toBe("ORB-12");
    expect(findIssueKey(["main", "ORB-13: thing", "ORB-14"], ["ORB"])).toBe("ORB-13");
    expect(findIssueKey(["x", "bump utf-8", "closes ORB-14"], ["ORB"])).toBe("ORB-14");
    expect(findIssueKey(["ABC-1"], ["ORB"])).toBeNull();
    expect(findIssueKey(["node-20", "see ABC-1"], [])).toBe("ABC-1");
  });

  it("takes the first submitted review by another person", () => {
    expect(
      firstReviewAt("ann", [
        review("Ann", "2026-01-01T00:00:00Z", "COMMENTED"),
        review("bo", null, "PENDING"),
        review("ci", "2026-01-02T00:00:00Z", "COMMENTED", "Bot"),
        review("cy", "2026-01-05T00:00:00Z"),
        review("bo", "2026-01-04T00:00:00Z", "CHANGES_REQUESTED"),
      ]),
    ).toBe("2026-01-04T00:00:00.000Z");
  });

  it("pages until the history window ends, skips bots and follows review pages", async () => {
    const { net, calls } = fake((_u, body) => {
      if (body.query.includes("node(id"))
        return json({
          data: {
            node: {
              page: { pageInfo: { hasNextPage: false }, nodes: [review("bo", "2026-12-03T00:00:00Z")] },
            },
          },
        });
      if (body.query.includes("nodes(ids"))
        return json({ data: { nodes: (body.variables.ids ?? []).map((id) => detail(id)) } });
      const nodes = body.variables.cursor
        ? [pull(3), pull(4, { updatedAt: "2026-01-01T00:00:00Z" })]
        : [
            pull(1, {
              reviews: {
                pageInfo: { hasNextPage: true, endCursor: "r" },
                nodes: [review("ann", "2026-12-02T00:00:00Z")],
              },
            }),
            pull(2, { author: { login: "dependabot", __typename: "Bot" } }),
          ];
      return json({
        data: { repository: { pullRequests: { pageInfo: { hasNextPage: true, endCursor: "p2" }, nodes } } },
      });
    });
    const d = await fetchGithub(gh, net, NOW);
    expect(d.pulls.map((p) => p.number)).toEqual([1, 3]);
    expect(d.pulls[0]).toMatchObject({
      id: "acme/web#1",
      issueKey: "ORB-1",
      firstReviewAt: "2026-12-03T00:00:00.000Z",
    });
    expect(d.users).toEqual([{ source: "github", id: "ann", name: "ann" }]);
    // Two pull request pages, the second review page of pull 1, and one batch of details.
    expect(calls).toHaveLength(4);
  });

  it("names the repository when it cannot be read, and hides the token on 401", async () => {
    await expect(
      fetchGithub(gh, fake(() => json({ data: { repository: null }, errors: [{ type: "NOT_FOUND" }] })).net, NOW),
    ).rejects.toThrow(/acme\/web/);
    const e = (await fetchGithub(gh, fake(() => json({}, 401)).net, NOW).catch((x: Error) => x)) as Error;
    expect(e.message).toMatch(/rejected the token/);
    expect(e.message).not.toContain("ghp_");
    expect(normalizeRepo("https://github.com/acme/web.git")).toBe("acme/web");
    expect(normalizeRepo("acme/..")).toBeNull();
  });

  it("reads requests, reviews, comments and commits, and leaves out bots, teams and pending reviews", async () => {
    const { net } = fake((_u, body) => {
      if (body.query.includes("nodes(ids"))
        return json({
          data: {
            nodes: [
              detail("PR_1", {
                timelineItems: conn([
                  { __typename: "ReadyForReviewEvent", createdAt: "2026-12-02T00:00:00Z" },
                  {
                    __typename: "ReviewRequestedEvent",
                    createdAt: "2026-12-03T00:00:00Z",
                    requestedReviewer: user("bo"),
                  },
                  {
                    __typename: "ReviewRequestedEvent",
                    createdAt: "2026-12-03T01:00:00Z",
                    requestedReviewer: { __typename: "Team" },
                  },
                  {
                    __typename: "ReviewRequestedEvent",
                    createdAt: "2026-12-03T02:00:00Z",
                    requestedReviewer: { __typename: "Bot", login: "ci[bot]" },
                  },
                  {
                    __typename: "ReviewRequestRemovedEvent",
                    createdAt: "2026-12-04T00:00:00Z",
                    requestedReviewer: user("bo"),
                  },
                ]),
                comments: conn([
                  comment("bo", "2026-12-05T00:00:00Z"),
                  { author: { __typename: "Bot", login: "ci[bot]" }, createdAt: "2026-12-05T01:00:00Z" },
                ]),
                reviewThreads: conn([
                  {
                    id: "T1",
                    comments: conn([
                      { ...comment("cy", "2026-12-06T00:00:00Z"), pullRequestReview: { state: "PENDING" } },
                      { ...comment("cy", "2026-12-07T00:00:00Z"), pullRequestReview: { state: "COMMENTED" } },
                    ]),
                  },
                ]),
                commits: conn([
                  commitNode("2026-12-02T12:00:00Z", {
                    state: "FAILURE",
                    contexts: conn([
                      { __typename: "CheckRun", conclusion: "FAILURE", completedAt: "2026-12-02T12:30:00Z" },
                      { __typename: "StatusContext", state: "SUCCESS", createdAt: "2026-12-02T12:40:00Z" },
                    ]),
                  }),
                ]),
              }),
            ],
          },
        });
      return json({
        data: {
          repository: {
            pullRequests: {
              pageInfo: { hasNextPage: false },
              nodes: [
                pull(1, {
                  reviews: conn([
                    review("bo", "2026-12-02T00:00:00Z"),
                    review("cy", null, "PENDING"),
                    review("ci", "2026-12-02T01:00:00Z", "COMMENTED", "Bot"),
                  ]),
                }),
              ],
            },
          },
        },
      });
    });
    const d = await fetchGithub(gh, net, NOW);
    expect(d.unread).toBe(0);
    expect(d.activity).toEqual([
      {
        pullId: "acme/web#1",
        readyAt: "2026-12-02T00:00:00.000Z",
        firstReadyAt: "2026-12-02T00:00:00.000Z",
        redrafts: [],
        requests: [{ reviewer: "bo", at: "2026-12-03T00:00:00.000Z", removedAt: "2026-12-04T00:00:00.000Z" }],
        reviews: [{ author: "bo", state: "approved", at: "2026-12-02T00:00:00.000Z" }],
        comments: [
          { author: "bo", at: "2026-12-05T00:00:00.000Z", kind: "issue" },
          { author: "cy", at: "2026-12-07T00:00:00.000Z", kind: "review" },
        ],
        commits: [
          {
            at: "2026-12-02T12:00:00.000Z",
            checks: "failed",
            checkedAt: "2026-12-02T12:30:00.000Z",
            runs: { passed: 1, failed: 1, running: 0 },
          },
        ],
      },
    ]);
  });

  it("reads every check context of a commit, so a failure past the first 50 sets the failing time", async () => {
    const { net, calls } = fake((_u, body) => {
      const q = body.query;
      if (q.includes("page: contexts"))
        return json({
          data: {
            node: {
              page: conn([{ __typename: "CheckRun", conclusion: "FAILURE", completedAt: "2026-12-02T12:30:00Z" }]),
            },
          },
        });
      if (q.includes("nodes(ids"))
        return json({
          data: {
            nodes: [
              detail("PR_1", {
                commits: conn([
                  commitNode("2026-12-02T12:00:00Z", {
                    id: "R1",
                    state: "FAILURE",
                    contexts: conn(
                      [{ __typename: "StatusContext", state: "SUCCESS", createdAt: "2026-12-02T12:10:00Z" }],
                      true,
                    ),
                  }),
                ]),
              }),
            ],
          },
        });
      return json({
        data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull(1)] } } },
      });
    });
    const [a] = (await fetchGithub(gh, net, NOW)).activity;
    expect(a!.commits).toEqual([
      {
        at: "2026-12-02T12:00:00.000Z",
        checks: "failed",
        checkedAt: "2026-12-02T12:30:00.000Z",
        runs: { passed: 1, failed: 1, running: 0 },
      },
    ]);
    expect(calls.some((c) => c.body.query.includes("page: contexts"))).toBe(true);
  });

  it("reads the second pages of reviews, comments, thread comments and commits", async () => {
    const more = (nodes: unknown[]) => json({ data: { node: { page: conn(nodes) } } });
    const { net } = fake((_u, body) => {
      const q = body.query;
      if (q.includes("page: reviews")) return more([review("cy", "2026-12-04T00:00:00Z")]);
      if (q.includes("page: comments") && q.includes("PullRequestReviewThread"))
        return more([{ ...comment("cy", "2026-12-08T00:00:00Z"), pullRequestReview: { state: "COMMENTED" } }]);
      if (q.includes("page: comments")) return more([comment("ci2", "2026-12-09T00:00:00Z")]);
      if (q.includes("page: commits")) return more([commitNode("2026-12-03T00:00:00Z")]);
      if (q.includes("nodes(ids"))
        return json({
          data: {
            nodes: [
              detail("PR_1", {
                comments: conn([comment("bo", "2026-12-05T00:00:00Z")], true),
                reviewThreads: conn([
                  {
                    id: "T1",
                    comments: conn([{ ...comment("cy", "2026-12-06T00:00:00Z"), pullRequestReview: null }], true),
                  },
                ]),
                commits: conn([commitNode("2026-12-02T12:00:00Z")], true),
              }),
            ],
          },
        });
      return json({
        data: {
          repository: {
            pullRequests: {
              pageInfo: { hasNextPage: false },
              nodes: [pull(1, { reviews: conn([review("bo", "2026-12-02T00:00:00Z")], true) })],
            },
          },
        },
      });
    });
    const [a] = (await fetchGithub(gh, net, NOW)).activity;
    expect(a!.reviews.map((r) => r.author)).toEqual(["bo", "cy"]);
    expect(a!.comments.map((c) => c.at)).toEqual([
      "2026-12-05T00:00:00.000Z",
      "2026-12-06T00:00:00.000Z",
      "2026-12-08T00:00:00.000Z",
      "2026-12-09T00:00:00.000Z",
    ]);
    expect(a!.commits.map((c) => c.at)).toEqual(["2026-12-02T12:00:00.000Z", "2026-12-03T00:00:00.000Z"]);
  });

  it("counts the checks of a commit by how each ended, running ones included", () => {
    const run = (conclusion: string | null) => ({ __typename: "CheckRun", conclusion, completedAt: null });
    const status = (state: string) => ({ __typename: "StatusContext", state, createdAt: null });
    const contexts = conn([
      run("SUCCESS"),
      run("SKIPPED"),
      run("TIMED_OUT"),
      run(null),
      status("SUCCESS"),
      status("ERROR"),
      status("PENDING"),
      status("EXPECTED"),
    ]);
    const a = toActivity(
      "acme/web#9",
      detail("PR_9", {
        commits: conn([commitNode("2026-12-02T12:00:00Z", { state: "PENDING", contexts })]),
      }) as unknown as RawDetail,
      [],
    );
    expect(a.commits[0]!.runs).toEqual({ passed: 3, failed: 2, running: 3 });
    expect(a.files).toBeUndefined();
  });

  it("keeps the three most changed files, over every page, also without check results", async () => {
    const file = (path: string, additions: number, deletions = 0) => ({ path, additions, deletions });
    const { net } = fake((_u, body) => {
      const q = body.query;
      if (q.includes("page: files")) return json({ data: { node: { page: conn([file("d.ts", 30, 30)]) } } });
      if (q.includes("nodes(ids")) {
        if (q.includes("statusCheckRollup"))
          return json({ data: null, errors: [{ type: "FORBIDDEN", message: "Resource not accessible" }] });
        return json({
          data: {
            nodes: [detail("PR_1", { files: conn([file("a.ts", 1), file("b.ts", 20, 5), file("c.ts", 9)], true) })],
          },
        });
      }
      return json({
        data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull(1)] } } },
      });
    });
    const [a] = (await fetchGithub(gh, net, NOW)).activity;
    expect(a!.files).toEqual([
      { path: "d.ts", lines: 60 },
      { path: "b.ts", lines: 25 },
      { path: "c.ts", lines: 9 },
    ]);
  });

  it("reads the activity without check results when the token cannot read them", async () => {
    const { net, calls } = fake((_u, body) => {
      if (body.query.includes("nodes(ids")) {
        if (body.query.includes("statusCheckRollup"))
          return json({ data: null, errors: [{ type: "FORBIDDEN", message: "Resource not accessible" }] });
        return json({
          data: {
            nodes: (body.variables.ids ?? []).map((id) =>
              detail(id, { commits: conn([commitNode("2026-12-02T12:00:00Z")]) }),
            ),
          },
        });
      }
      return json({
        data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull(1)] } } },
      });
    });
    const d = await fetchGithub(gh, net, NOW);
    expect(d.pulls).toHaveLength(1);
    expect(d.activity[0]!.commits).toEqual([{ at: "2026-12-02T12:00:00.000Z", checks: null, checkedAt: null }]);
    expect(d.unread).toBe(0);
    expect(d.unreadReason).toBeNull();
    expect(calls.filter((c) => c.body.query.includes("nodes(ids"))).toHaveLength(2);
  });

  for (const [name, failure] of [
    ["RATE_LIMITED", () => json({ errors: [{ type: "RATE_LIMITED" }] })],
    ["NOT_FOUND", () => json({ errors: [{ type: "NOT_FOUND" }] })],
    ["an HTTP 403 rate limit", () => json({}, 403, { "retry-after": "3600" })],
    ["an HTTP 403 without rate limit headers", () => json({}, 403)],
  ] as const) {
    it(`does not turn check results off for ${name}, which is not a permission refusal`, async () => {
      let refused = false;
      const { net, calls } = fake((_u, body) => {
        if (body.query.includes("nodes(ids")) {
          if (refused)
            return json({
              data: {
                nodes: (body.variables.ids ?? []).map((id) =>
                  detail(id, { commits: conn([commitNode("2026-12-02T12:00:00Z")]) }),
                ),
              },
            });
          refused = true;
          return failure();
        }
        return json({
          data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull(1)] } } },
        });
      });
      const d = await fetchGithub(gh, net, NOW);
      expect(d.activity).toEqual([]);
      expect(d.unread).toBe(1);
      expect(calls.filter((c) => c.body.query.includes("nodes(ids"))).toHaveLength(1);
    });
  }

  it("keeps the pull requests when their activity cannot be read, and counts them as unread", async () => {
    const { net } = fake((_u, body) =>
      body.query.includes("nodes(ids")
        ? json({ errors: [{ message: "boom" }] })
        : json({
            data: {
              repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull(1), pull(2)] } },
            },
          }),
    );
    const d = await fetchGithub(gh, net, NOW);
    expect(d.pulls).toHaveLength(2);
    expect(d.activity).toEqual([]);
    expect(d.unread).toBe(2);
    expect(d.unreadReason).toBe("GitHub could not answer the query for repository acme/web. Try again later.");
    expect(d.unreadReason).not.toContain("boom");
  });

  it("says the token was rejected when only the activity query gets HTTP 401", async () => {
    const { net } = fake((_u, body) =>
      body.query.includes("nodes(ids")
        ? json({}, 401)
        : json({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull(1)] } } } }),
    );
    const d = await fetchGithub(gh, net, NOW);
    expect(d.pulls).toHaveLength(1);
    expect(d.unread).toBe(1);
    expect(d.unreadReason).toContain("rejected the token");
  });

  it("gives the first unread reason across repositories", async () => {
    const { net } = fake((_u, body) => {
      if (body.query.includes("nodes(ids")) {
        if ((body.variables.ids ?? []).includes("PR_web")) return json({ errors: [{ message: "boom" }] });
        return json({ errors: [{ type: "RATE_LIMITED" }] });
      }
      const pr = body.variables.name === "web" ? pull(1, { id: "PR_web" }) : pull(2, { id: "PR_api" });
      return json({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pr] } } } });
    });
    const d = await fetchGithub({ ...gh, repos: ["acme/web", "acme/api"] }, net, NOW);
    expect(d.unread).toBe(2);
    expect(d.unreadReason).toBe("GitHub could not answer the query for repository acme/web. Try again later.");
  });

  it("turns one pull request's details into activity, with no checks when the rollup is missing", () => {
    const a = toActivity(
      "acme/web#9",
      detail("PR_9", {
        commits: conn([commitNode("2026-12-02T12:00:00Z", null)]),
        timelineItems: conn([
          { __typename: "ReviewRequestRemovedEvent", createdAt: "2026-12-02T13:00:00Z", requestedReviewer: user("bo") },
        ]),
      }) as unknown as RawDetail,
      [],
    );
    expect(a).toEqual({
      pullId: "acme/web#9",
      readyAt: null,
      firstReadyAt: null,
      redrafts: [],
      requests: [],
      reviews: [],
      comments: [],
      commits: [{ at: "2026-12-02T12:00:00.000Z", checks: null, checkedAt: null }],
    });
  });
});

describe("github hosts", () => {
  it("picks the GraphQL endpoint for each kind of host", async () => {
    expect(githubGraphqlUrl("github.com")).toBe("https://api.github.com/graphql");
    expect(githubGraphqlUrl("acme.ghe.com")).toBe("https://api.acme.ghe.com/graphql");
    expect(githubGraphqlUrl("github.acme.com")).toBe("https://github.acme.com/api/graphql");
    const { net, calls } = fake(() => json({ data: { viewer: { login: "ann" } } }));
    expect(await checkGithub({ ...gh, host: "github.acme.com" }, net)).toBe("ann");
    expect(calls[0]!.url.href).toBe("https://github.acme.com/api/graphql");
  });

  it("accepts bare hostnames and pasted https addresses only", () => {
    expect(normalizeGithubHost(" GitHub.Acme.com ")).toBe("github.acme.com");
    expect(normalizeGithubHost("https://acme.ghe.com/org/repo")).toBe("acme.ghe.com");
    expect(normalizeGithubHost("api.acme.ghe.com")).toBe("acme.ghe.com");
    expect(normalizeGithubHost("www.github.com")).toBe("github.com");
    for (const bad of [
      "",
      "github",
      "localhost",
      "a.localhost",
      "http://github.acme.com",
      "github.acme.com:8443",
      "https://github.acme.com:8443",
      "u@github.acme.com",
      "https://u:p@github.acme.com",
      "github.acme.com/x",
      "evil.com\\@github.com",
      "127.0.0.1",
      "0x7f.0.0.1",
      "10.1",
      "[::1]",
      "-a.com",
      "a..com",
      "github.acme.com.",
    ])
      expect(normalizeGithubHost(bad), bad).toBeNull();
  });

  it("accepts repository addresses on the configured host", () => {
    expect(normalizeRepo("https://github.acme.com/acme/web.git", "github.acme.com")).toBe("acme/web");
    expect(normalizeRepo("https://github.com/acme/web", "github.acme.com")).toBeNull();
    expect(normalizeRepo("jane_acme/tool", "acme.ghe.com")).toBe("jane_acme/tool");
  });

  it("marks drafts", async () => {
    const page = { pageInfo: { hasNextPage: false }, nodes: [pull(1, { isDraft: true }), pull(2)] };
    const d = await fetchGithub(gh, fake(() => json({ data: { repository: { pullRequests: page } } })).net, NOW);
    expect(d.pulls.map((p) => p.draft)).toEqual([true, false]);
  });

  it("points at the CLI on a certificate error and explains single sign-on", async () => {
    const net = (f: () => Promise<Response>) => ({
      ...githubNet("github.acme.com", "token"),
      fetch: f as typeof fetch,
      sleep: async () => {},
    });
    const broken = async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "SELF_SIGNED_CERT_IN_CHAIN" } });
    };
    await expect(checkGithub(gh, net(broken))).rejects.toThrow(/GitHub CLI option/);
    await expect(
      checkGithub(
        gh,
        net(async () => json({}, 403, { "x-github-sso": "required; url=x" })),
      ),
    ).rejects.toThrow(/single sign-on/);
  });

  it("does not resend a timed-out GitHub read with a token", async () => {
    const { net, calls } = fake(() => {
      throw new DOMException("timeout", "TimeoutError");
    });
    await expect(fetchGithub(gh, net, NOW)).rejects.toThrow(/Could not reach GitHub/);
    expect(calls).toHaveLength(1);
  });

  it("says when a 200 reply is a sign-in page, and does not retry it", async () => {
    const { net, calls } = fake(() => new Response("<html>Sign in</html>", { status: 200 }));
    const e = (await fetchGithub(gh, net, NOW).catch((x: Error) => x)) as Error;
    expect(e.message).toMatch(/page instead of data/);
    expect(e.message).toMatch(/address or sign-in/);
    expect(e.message).not.toContain("<html>");
    expect(calls).toHaveLength(1);
  });

  it("says when GitHub sends the request somewhere else, once and without following it", async () => {
    const { net, calls } = fake(
      () => new Response(null, { status: 302, headers: { location: "https://sso.example.com/login" } }),
    );
    // Like real fetch: a redirect that is not allowed to be followed is a network error.
    const strict = {
      ...net,
      fetch: (async (input: string, init: RequestInit) => {
        if (init.redirect === "error") throw new TypeError("fetch failed");
        return net.fetch(input, init);
      }) as typeof fetch,
    };
    const e = (await fetchGithub(gh, strict, NOW).catch((x: Error) => x)) as Error;
    expect(e.message).toMatch(/sent the request somewhere else/);
    expect(e.message).toMatch(/address or sign-in/);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.init.redirect).toBe("manual");
  });

  it("retries an empty 200 reply, since a dropped gh connection gives one", async () => {
    const { net, calls } = fake(() => new Response("", { status: 200 }));
    await expect(fetchGithub(gh, net, NOW)).rejects.toThrow(/Could not reach GitHub/);
    expect(calls).toHaveLength(4);
  });

  it("reads a secondary rate limit in a 403 body as a rate limit, once, without repeating the text", async () => {
    for (const message of [
      "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
      "You have triggered an abuse detection mechanism.",
    ]) {
      const { net, calls } = fake(() => json({ message }, 403, { "x-ratelimit-remaining": "4999" }));
      const e = (await checkGithub(gh, net).catch((x: Error) => x)) as Error;
      expect(e.message).toMatch(/rate limit reached/);
      expect(e.message).not.toMatch(/secondary|abuse/);
      expect(e).toHaveProperty("status", 429);
      expect(calls).toHaveLength(1);
    }
  });

  it("reads a secondary rate limit in a GraphQL error that has only a message", async () => {
    const message = "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.";
    const { net } = fake(() => json({ errors: [{ message }] }));
    await expect(checkGithub(gh, net)).rejects.toThrow(/rate limit reached/);
  });
});

// The fake is a shell-launched script, which Windows cannot run as "gh".
describe.skipIf(process.platform === "win32")("github through the CLI", () => {
  const path = process.env.PATH;
  const dir = mkdtempSync(join(tmpdir(), "muster-gh-"));
  const log = join(dir, "log.json");
  const cli = { ...gh, host: "github.acme.com", auth: "cli" as const, token: "" };
  const net = () => ({ ...githubNet("github.acme.com", "cli"), sleep: async () => {} });

  /** Puts a `gh` on PATH that records its arguments and body, then prints what it is told to. */
  function fakeGh(stdout: string, code = 0, stderr = "") {
    writeFileSync(
      join(dir, "gh"),
      `#!${process.execPath}
const fs = require("fs");
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), body: fs.readFileSync(0, "utf8") }));
process.stderr.write(${JSON.stringify(stderr)});
process.stdout.write(${JSON.stringify(stdout)}, () => process.exit(${code}));
`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    process.env.PATH = `${dir}${delimiter}${path}`;
  }
  const http = (status: string, body: unknown, headers: string[] = []) =>
    `HTTP/2.0 ${status}\n${["Content-Type: application/json", ...headers].map((h) => `${h}\r\n`).join("")}\r\n${JSON.stringify(body)}`;
  afterEach(() => {
    process.env.PATH = path;
  });

  it("runs gh for the host, sends the query on stdin and reads the answer", async () => {
    fakeGh(http("200 OK", { data: { viewer: { login: "ann" } } }));
    expect(await checkGithub(cli, net())).toBe("ann");
    const sent = JSON.parse(readFileSync(log, "utf8"));
    expect(sent.args).toEqual(["api", "graphql", "--hostname", "github.acme.com", "--include", "--input", "-"]);
    expect(JSON.parse(sent.body).query).toContain("viewer");
  });

  it("says when gh is not installed", async () => {
    process.env.PATH = mkdtempSync(join(tmpdir(), "muster-empty-"));
    await expect(checkGithub(cli, net())).rejects.toThrow(/not installed.*cli\.github\.com/);
  });

  it("says how to sign in, without repeating stderr", async () => {
    fakeGh("", 4, "To get started with GitHub CLI, please run:  gh auth login\nprivate detail");
    const e = (await checkGithub(cli, net()).catch((x: Error) => x)) as Error;
    expect(e.message).toContain("gh auth login --hostname github.acme.com");
    expect(e.message).not.toContain("private");
  });

  it("does not resend a timed-out request through the CLI", async () => {
    // A gh that never answers: each start leaves a line in the log, and the request is cut off after 1 s.
    const starts = join(dir, "starts.txt");
    writeFileSync(join(dir, "gh"), `#!/bin/sh\necho started >> ${starts}\nexec sleep 60\n`);
    chmodSync(join(dir, "gh"), 0o755);
    process.env.PATH = `${dir}${delimiter}${path}`;
    await expect(
      request(net(), "https://github.acme.com/api/graphql", { method: "POST" }, "GitHub", "your account", 1000),
    ).rejects.toThrow(/Could not reach GitHub/);
    expect(readFileSync(starts, "utf8").match(/started/g)).toHaveLength(1);
  });

  it("reads the body when gh fails on a GraphQL error", async () => {
    fakeGh(
      http("200 OK", { data: { repository: null }, errors: [{ type: "NOT_FOUND", message: "secret text" }] }),
      1,
      "gh: secret text",
    );
    await expect(fetchGithub(cli, net(), NOW)).rejects.toThrow(/No access to repository acme\/web/);
    fakeGh(
      http("200 OK", {
        errors: [{ type: "FORBIDDEN", message: "Resource protected by organization SAML enforcement." }],
      }),
      1,
    );
    await expect(checkGithub(cli, net())).rejects.toThrow(/gh auth refresh/);
  });

  it("maps a 403 rate limit and an expired sign-in", async () => {
    fakeGh(
      http("403 Forbidden", {}, [
        "X-Ratelimit-Remaining: 0",
        `X-Ratelimit-Reset: ${Math.floor(Date.now() / 1000) + 3600}`,
      ]),
      1,
    );
    await expect(checkGithub(cli, net())).rejects.toThrow(/rate limit/);
    fakeGh(http("401 Unauthorized", { message: "Bad credentials" }), 1);
    await expect(checkGithub(cli, net())).rejects.toThrow(/gh auth login/);
  });

  it("hints at the VPN when nothing comes back", async () => {
    fakeGh("", 1, "error connecting to github.acme.com");
    await expect(checkGithub(cli, net())).rejects.toThrow(/VPN/);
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
    db.saveSettings({ githubRepos: ["acme/web"], githubAuth: "token" });
    db.setSecret("githubToken", gh.token);
    vi.stubGlobal(
      "fetch",
      fake((_u, body) =>
        body.query.includes("nodes(ids")
          ? json({ data: { nodes: (body.variables.ids ?? []).map((id) => detail(id)) } })
          : json({
              data: {
                repository: {
                  pullRequests: {
                    pageInfo: { hasNextPage: false },
                    nodes: [pull(1, { updatedAt: new Date().toISOString() })],
                  },
                },
              },
            }),
      ).net.fetch,
    );
    expect(await sync.syncGithub()).toEqual({ ok: true, message: "Synced 1 pull request from 1 repository." });
    expect(db.loadSnapshot().pulls).toHaveLength(1);
    expect(db.listPullActivity()).toEqual([expect.objectContaining({ pullId: "acme/web#1" })]);

    // The activity query fails: the pull requests are still saved, and the message says so.
    vi.stubGlobal(
      "fetch",
      fake((_u, body) =>
        body.query.includes("nodes(ids")
          ? json({ errors: [{ message: "boom" }] })
          : json({
              data: {
                repository: {
                  pullRequests: {
                    pageInfo: { hasNextPage: false },
                    nodes: [pull(1, { updatedAt: new Date().toISOString() })],
                  },
                },
              },
            }),
      ).net.fetch,
    );
    expect(await sync.syncGithub()).toEqual({
      ok: true,
      message:
        "Synced 1 pull request from 1 repository. Review activity could not be read for 1 pull request. GitHub could not answer the query for repository acme/web. Try again later.",
    });
    expect(db.loadSnapshot().pulls).toHaveLength(1);
    expect(db.listPullActivity()).toEqual([]);

    // A rate limit on the activity query: the saved message says why and what to do.
    vi.stubGlobal(
      "fetch",
      fake((_u, body) =>
        body.query.includes("nodes(ids")
          ? json({ errors: [{ type: "RATE_LIMITED" }] })
          : json({
              data: {
                repository: {
                  pullRequests: {
                    pageInfo: { hasNextPage: false },
                    nodes: [pull(1, { updatedAt: new Date().toISOString() })],
                  },
                },
              },
            }),
      ).net.fetch,
    );
    const limited =
      "Synced 1 pull request from 1 repository. Review activity could not be read for 1 pull request. GitHub rate limit reached while reading repository acme/web. Try again later.";
    expect(await sync.syncGithub()).toEqual({ ok: true, message: limited });
    expect(db.lastSyncs()[0]).toMatchObject({ source: "github", ok: true, message: limited });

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

describe("checking the repositories", () => {
  const gh = { host: "github.com", auth: "token" as const, token: "x".repeat(20) };
  it("fails on one that cannot be read, and names it", async () => {
    const asked: unknown[] = [];
    const net = {
      fetch: (async (_: unknown, init: RequestInit) => {
        const { variables } = JSON.parse(String(init.body));
        asked.push(variables);
        if (variables.name === "gone") return Response.json({ errors: [{ type: "NOT_FOUND" }] });
        if (variables.name) return Response.json({ data: { repository: {} } });
        return Response.json({ data: { viewer: { login: "ann" } } });
      }) as typeof fetch,
    };
    expect(await checkGithub(gh, net, ["acme/app"])).toBe("ann");
    expect(asked).toContainEqual({ owner: "acme", name: "app" });
    await expect(checkGithub(gh, net, ["acme/gone"])).rejects.toThrow("No access to repository acme/gone");
  });

  it("fails on a repository that GitHub answers with no repository at all", async () => {
    const empty = {
      fetch: (async () => Response.json({ data: { repository: null } })) as typeof fetch,
    };
    await expect(checkGithub(gh, empty, ["acme/app"])).rejects.toThrow("No access to repository acme/app in GitHub");
  });
});
