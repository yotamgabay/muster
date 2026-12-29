import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-db-"));
let db: typeof import("@/lib/db");
beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  db.setMode("live");
  // Stored pull requests count only while GitHub is connected.
  db.saveSettings({ githubRepos: ["acme/app"] });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ana = {
  name: "Ana",
  role: "Web",
  groupName: "North",
  focus: 80,
  jiraAccountId: "j1",
  githubLogin: "Ana",
  active: true,
};

it("round trips a member and takes their presence and notes with them", () => {
  const id = db.saveMember(ana);
  expect(db.listMembers()).toEqual([{ id, ...ana }]);
  db.saveMember({ id, ...ana, active: false, githubLogin: "" });
  expect(db.listMembers()[0]).toMatchObject({ active: false, githubLogin: null });

  db.setPresence([{ memberId: id, day: "2026-01-05" }], "sick");
  db.setPresence([{ memberId: id, day: "2026-01-05" }], "remote");
  expect(db.loadSnapshot().presence).toEqual([{ memberId: id, day: "2026-01-05", status: "remote" }]);

  db.addNote(id, "2026-01-05", "Ask about leave");
  const [note] = db.listNotes(id);
  db.setNoteDone(note?.id ?? 0, true);
  expect(db.listNotes(id)[0]?.done).toBe(true);
  expect(db.listNotes(id + 1)).toEqual([]);

  db.deleteMember(id);
  expect([db.listNotes(), db.loadSnapshot().presence]).toEqual([[], []]);
});

it("rolls a failed write back as a whole", () => {
  const id = db.saveMember({ ...ana, jiraAccountId: "j2", githubLogin: "bo" });
  const cells = [
    { memberId: id, day: "2026-01-05" },
    { memberId: 999, day: "2026-01-05" },
  ];
  expect(() => db.setPresence(cells, "office")).toThrow();
  expect(db.loadSnapshot().presence).toEqual([]);
  expect(() => db.saveMember({ ...ana, jiraAccountId: "j3", githubLogin: "BO" })).toThrow(/UNIQUE/);
});

it("remembers how far back the last GitHub sync looked, so widening the setting does not change it", () => {
  db.saveGithub({ pulls: [], users: [], historyDays: 30 });
  db.saveSettings({ historyDays: 90 });
  expect(db.loadSnapshot().settings).toMatchObject({ historyDays: 90, githubSyncedDays: 30 });
});

it("keeps settings and secrets, readable by the owner only", () => {
  db.saveSettings({ workWeek: [0, 1], jiraBoardId: null });
  expect(db.getSettings()).toMatchObject({ workWeek: [0, 1], jiraBoardId: null, historyDays: 90 });
  db.setSecret("jiraToken", "abc12345");
  expect(db.getSecret("jiraToken")).toBe("abc12345");
  db.setSecret("jiraToken", null);
  expect(db.hasSecret("jiraToken")).toBe(false);
  if (process.platform !== "win32") expect(statSync(join(dir, "muster.db")).mode & 0o777).toBe(0o600);
});

it("counts a pull waiting for review from ready time, not from a review made while it was a draft", async () => {
  const { waitingForReview } = await import("@/lib/brief");
  const at = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();
  const pull = {
    id: "acme/app#7",
    repo: "acme/app",
    number: 7,
    title: "Draft, then ready",
    author: "g1",
    createdAt: at(5, 9),
    firstReviewAt: at(5, 18),
    mergedAt: null,
    closedAt: null,
    additions: 4,
    deletions: 1,
    draft: false,
    issueKey: null,
    url: "https://github.com/acme/app/pull/7",
  };
  const member = { ...ana, id: 1, githubLogin: "g1" };
  // An earlier test leaves another work week behind, and these dates are a Monday to a Wednesday.
  db.saveSettings({ workWeek: [1, 2, 3, 4, 5] });
  db.saveGithub({
    pulls: [pull],
    users: [],
    activity: [
      {
        pullId: pull.id,
        readyAt: at(6, 9),
        requests: [],
        reviews: [{ author: "bob", state: "commented", at: at(5, 18) }],
        comments: [],
        commits: [],
      },
    ],
  });
  const waiting = waitingForReview({ ...db.loadSnapshot(), members: [member] }, new Date(2026, 0, 7, 10));
  expect(waiting).toHaveLength(1);
  expect(waiting[0]?.days).toBeGreaterThanOrEqual(1);
  expect(waiting[0]?.days).toBeLessThan(1.5);

  db.saveGithub({
    pulls: [pull],
    users: [],
    activity: [
      {
        pullId: pull.id,
        readyAt: at(6, 9),
        requests: [],
        reviews: [
          { author: "bob", state: "commented", at: at(5, 18) },
          { author: "bob", state: "approved", at: at(6, 12) },
        ],
        comments: [],
        commits: [],
      },
    ],
  });
  expect(waitingForReview({ ...db.loadSnapshot(), members: [member] }, new Date(2026, 0, 7, 10))).toEqual([]);
});

it("starts the review clock when the pull request was first ready, not when its draft was opened", async () => {
  const { issueFlows } = await import("@/lib/metrics");
  const at = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();
  const pull = {
    id: "acme/app#8",
    repo: "acme/app",
    number: 8,
    title: "Draft, then ready",
    author: "g1",
    createdAt: at(5, 9),
    firstReviewAt: null,
    mergedAt: at(8, 9),
    closedAt: at(8, 9),
    additions: 4,
    deletions: 1,
    draft: false,
    issueKey: "A-1",
    url: "https://github.com/acme/app/pull/8",
  };
  db.saveSettings({ workWeek: [1, 2, 3, 4, 5] });
  db.saveGithub({
    pulls: [pull],
    users: [],
    activity: [
      {
        pullId: pull.id,
        readyAt: at(7, 15),
        firstReadyAt: at(7, 9),
        requests: [],
        reviews: [],
        comments: [],
        commits: [],
      },
    ],
  });
  const done = {
    key: "A-1",
    summary: "A-1",
    type: "Story",
    status: "Done",
    statusCategory: "done" as const,
    assigneeId: null,
    points: null,
    createdAt: at(1, 9),
    resolvedAt: at(8, 9),
    sprintId: null,
    url: "",
  };
  const [flow] = issueFlows({ ...db.loadSnapshot(), issues: [done] });
  expect(flow?.reviewDays).toBeCloseTo(1);
});

it("marks a draft that was never ready, but not one that was re-drafted, and survives saving again", () => {
  const at = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();
  const draft = (number: number) => ({
    id: `acme/app#${number}`,
    repo: "acme/app",
    number,
    title: "Draft",
    author: "g1",
    createdAt: at(6, 9),
    firstReviewAt: null,
    mergedAt: null,
    closedAt: null,
    additions: 4,
    deletions: 1,
    draft: true,
    issueKey: null,
    url: "",
  });
  db.saveGithub({
    pulls: [
      draft(20),
      draft(21),
      // A draft merged by a push: it was never marked ready, but it is finished work, not an open draft.
      { ...draft(22), mergedAt: at(8, 9), closedAt: at(8, 9) },
      { ...draft(23), mergedAt: at(8, 9), closedAt: at(8, 9) },
    ],
    users: [],
    activity: [
      {
        pullId: "acme/app#21",
        readyAt: null,
        redrafts: [{ from: at(7, 9), to: null }],
        requests: [],
        reviews: [],
        comments: [],
        commits: [],
      },
      {
        pullId: "acme/app#23",
        readyAt: null,
        requests: [],
        reviews: [],
        comments: [],
        commits: [],
      },
    ],
  });
  const loaded = db.loadSnapshot().pulls;
  const neverReady = (number: number) => loaded.find((p) => p.number === number)?.neverReady;
  expect([20, 21, 22, 23].map(neverReady)).toEqual([true, undefined, undefined, undefined]);
  expect(() => db.saveGithub({ pulls: loaded, users: [], activity: db.listPullActivity() })).not.toThrow();
  const again = db.loadSnapshot().pulls;
  expect(again.map((p) => [p.number, !!p.neverReady]).sort()).toEqual([
    [20, true],
    [21, false],
    [22, false],
    [23, false],
  ]);
});

it("ends dev time at a draft's first ready for review, not when the draft was opened", async () => {
  const { issueFlows } = await import("@/lib/metrics");
  const at = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();
  const pull = {
    id: "acme/app#22",
    repo: "acme/app",
    number: 22,
    title: "Draft, then ready",
    author: "g1",
    createdAt: at(6, 9),
    firstReviewAt: null,
    mergedAt: at(8, 9),
    closedAt: at(8, 9),
    additions: 4,
    deletions: 1,
    draft: false,
    issueKey: "A-2",
    url: "https://github.com/acme/app/pull/22",
  };
  db.saveSettings({ workWeek: [1, 2, 3, 4, 5] });
  db.saveGithub({
    pulls: [pull],
    users: [],
    activity: [
      {
        pullId: pull.id,
        readyAt: at(7, 9),
        firstReadyAt: at(7, 9),
        requests: [],
        reviews: [],
        comments: [],
        commits: [],
      },
    ],
  });
  const done = {
    key: "A-2",
    summary: "A-2",
    type: "Story",
    status: "Done",
    statusCategory: "done" as const,
    assigneeId: null,
    points: null,
    createdAt: at(1, 9),
    resolvedAt: at(8, 9),
    sprintId: null,
    url: "",
  };
  const transitions = [{ issueKey: "A-2", at: at(5, 9), from: "To Do", to: "In Progress" }];
  const [flow] = issueFlows({ ...db.loadSnapshot(), issues: [done], transitions });
  // Dev: Monday 9:00 to Wednesday 9:00 (the first ready); review: Wednesday to Thursday.
  expect(flow?.devDays).toBeCloseTo(2);
  expect(flow?.reviewDays).toBeCloseTo(1);
});

it("stops presenting stored pull requests while GitHub is disconnected, and shows them again on reconnect", async () => {
  const { waitingForReview } = await import("@/lib/brief");
  const { GET } = await import("@/app/api/headsup/route");
  const at = (day: number, hour: number) => new Date(2026, 0, day, hour).toISOString();
  const pull = {
    id: "acme/app#9",
    repo: "acme/app",
    number: 9,
    title: "Waiting for review",
    author: "g1",
    createdAt: at(5, 9),
    firstReviewAt: null,
    mergedAt: null,
    closedAt: null,
    additions: 4,
    deletions: 1,
    draft: false,
    issueKey: null,
    url: "https://github.com/acme/app/pull/9",
  };
  const member = { ...ana, id: 1, githubLogin: "g1" };
  const now = new Date(2026, 0, 7, 10);
  const waiting = () => waitingForReview({ ...db.loadSnapshot(), members: [member] }, now);
  db.saveSettings({
    workWeek: [1, 2, 3, 4, 5],
    githubHost: "github.com",
    githubAuth: "cli",
    githubRepos: ["acme/app"],
  });
  db.saveGithub({ pulls: [pull], users: [] });
  expect(waiting()).toHaveLength(1);

  db.saveSettings({ githubRepos: [] });
  expect(waiting()).toEqual([]);
  const body = await (await GET()).json();
  expect(body.items.filter((x: { kind: string }) => x.kind === "review")).toEqual([]);

  db.saveSettings({ githubRepos: ["acme/app"] });
  expect(waiting()).toHaveLength(1);
});
