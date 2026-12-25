import { expect, it } from "vitest";
import { needsYou, standup, standupText, talkingPoints, thinDays } from "@/lib/brief";
import type { Issue, Member, PullRequest, Snapshot, SprintPlan } from "@/lib/types";

/** January 2026: the 5th is a Monday. */
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
const day = (d: number) => `2026-01-${String(d).padStart(2, "0")}`;
const member = (id: number, name: string): Member => ({
  id,
  name,
  role: "",
  focus: 100,
  jiraAccountId: `j${id}`,
  githubLogin: `g${id}`,
  active: true,
});
const pull = (n: number, over: Partial<PullRequest> = {}): PullRequest => ({
  id: `a/b#${n}`,
  repo: "a/b",
  number: n,
  title: `PR ${n}`,
  author: "G1",
  createdAt: at(5),
  firstReviewAt: null,
  mergedAt: null,
  closedAt: null,
  additions: 1,
  deletions: 1,
  draft: false,
  issueKey: null,
  url: "u",
  ...over,
});
const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: "Thing",
  type: "Story",
  status: "In Progress",
  statusCategory: "doing",
  assigneeId: "j1",
  points: 1,
  createdAt: at(1),
  resolvedAt: null,
  sprintId: null,
  url: "",
  ...over,
});
const base = (over: Partial<Snapshot> = {}): Snapshot => ({
  members: [member(1, "Ana Lee"), member(2, "Bo Ek"), member(3, "Cy Fox")],
  holidays: [],
  issues: [],
  transitions: [],
  pulls: [],
  sprints: [],
  presence: [1, 2, 3].map((id) => ({ memberId: id, day: day(7), status: "office" as const })),
  settings: {
    workWeek: [1, 2, 3, 4, 5],
    devStatuses: ["In Progress"],
    reviewStatuses: [],
    doneStatuses: ["Done"],
    historyDays: 90,
    jiraSite: "",
    jiraEmail: "",
    jiraProjects: [],
    jiraBoardId: null,
    githubHost: "github.com",
    githubAuth: "cli",
    githubRepos: [],
    hebrewHolidays: false,
  },
  ...over,
});
const now = new Date(2026, 0, 7, 10);

it("asks for nothing when all is well", () => expect(needsYou(base(), null, now)).toEqual([]));

it("flags unreviewed pull requests after a working day, not drafts, reviewed or fresh ones", () => {
  const items = needsYou(
    base({
      pulls: [
        pull(1),
        pull(2, { draft: true }),
        pull(3, { firstReviewAt: at(6) }),
        pull(4, { createdAt: at(7, 8) }),
        pull(5, { closedAt: at(6) }),
      ],
    }),
    null,
    now,
  );
  expect(items.map((i) => i.title)).toEqual(["Ana’s pull request needs a reviewer"]);
  expect(items[0]!.detail).toBe("PR 1. Waiting 2 days.");
});

it("flags unmarked people, thin days and overload", () => {
  const s = base({
    presence: [
      { memberId: 1, day: day(7), status: "office" },
      { memberId: 2, day: day(9), status: "vacation" },
      { memberId: 3, day: day(9), status: "sick" },
    ],
  });
  expect(thinDays(s, day(7), day(14))).toEqual([{ day: day(9), present: 1 }]);
  const plan = { members: [{ memberId: 1, assigned: 9, likely: 4, high: 5, basis: "own" }] } as unknown as SprintPlan;
  expect(needsYou(s, { name: "S2", plan }, now).map((i) => i.title)).toEqual([
    "Ana has too much in S2",
    "Only 1 of 3 in on Fri 9 Jan",
    "2 people not marked today",
  ]);
});

it("builds standup from the previous working day and lists who is away", () => {
  const s = base({
    issues: [
      issue("A-1", { status: "Done", statusCategory: "done" }),
      issue("A-2"),
      issue("A-3", { status: "Done", statusCategory: "done" }),
    ],
    transitions: [
      { issueKey: "A-1", at: at(8), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(9), from: "In Progress", to: "Done" },
      { issueKey: "A-2", at: at(9), from: "To Do", to: "In Progress" },
      { issueKey: "A-3", at: at(6), from: "To Do", to: "In Progress" },
      { issueKey: "A-3", at: at(7), from: "In Progress", to: "Done" },
    ],
    presence: [{ memberId: 3, day: day(12), status: "vacation" }],
  });
  const st = standup(s, new Date(2026, 0, 12, 10)); // Monday looks back to Friday
  expect(st.since).toBe(day(9));
  expect(st.rows[0]!.finished.map((f) => f.issue.key)).toEqual(["A-1"]);
  expect(st.rows[0]!.now.map((f) => f.issue.key)).toEqual(["A-2"]);
  expect(st.away.map((a) => a.member.name)).toEqual(["Cy Fox"]);
  expect(standupText(st, day(12))).toContain(
    "Ana Lee\n- Finished: A-1 Thing\n- In progress: A-2 Thing\n\nBo Ek\n- No tracked work\n\nAway: Cy Fox",
  );
});

it("suggests a break only with 90 days of records and no vacation booked", () => {
  const old = { memberId: 1, day: "2025-09-01", status: "office" as const };
  expect(talkingPoints(base({ presence: [old] }), 1, now)).toHaveLength(1);
  expect(talkingPoints(base({ presence: [old, { memberId: 1, day: day(20), status: "vacation" }] }), 1, now)).toEqual(
    [],
  );
  expect(talkingPoints(base(), 1, now)).toEqual([]);
});
