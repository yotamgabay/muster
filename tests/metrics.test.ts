import { describe, expect, it } from "vitest";
import { standup, todayPeople } from "@/lib/brief";
import {
  dist,
  issueFlows,
  memberStats,
  presenceCounts,
  sizeTable,
  unlistedStatuses,
  weeklyTrend,
  workingDaysBetween,
} from "@/lib/metrics";
import type { Issue, PullActivity, PullRequest, Snapshot, Transition } from "@/lib/types";

/** Local time in January 2026. The 5th is a Monday. */
const at = (day: number, hour = 0) => new Date(2026, 0, day, hour).toISOString();
const d = (day: number) => `2026-01-${String(day).padStart(2, "0")}`;

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    members: [
      {
        id: 1,
        name: "Ana",
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: "j1",
        githubLogin: "Ana",
        active: true,
      },
    ],
    presence: [],
    holidays: [],
    issues: [],
    transitions: [],
    pulls: [],
    sprints: [],
    settings: {
      workWeek: [1, 2, 3, 4, 5],
      devStatuses: ["In Progress"],
      reviewStatuses: ["In Review"],
      doneStatuses: ["Done"],
      blockedStatuses: ["Blocked"],
      historyDays: 90,
      jiraSite: "",
      jiraEmail: "",
      jiraProjects: [],
      jiraBoardId: null,
      githubHost: "github.com",
      githubAuth: "cli",
      githubRepos: [],
      hebrewHolidays: false,
      llmUrl: "",
      summaryModel: "",
      wordsModel: "fast",
      googleClientId: "",
      llmModel: "",
      taskHow: "",
      taskTitle: "{title}",
      taskBody: "",
      taskProject: "",
      taskType: "Task",
      taskLang: "meeting",
      estimateField: { id: "customfield_9", name: "Estimate" },
    },
    ...over,
  };
}
const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: key,
  type: "Story",
  status: "Done",
  statusCategory: "done",
  assigneeId: "j1",
  points: null,
  estimate: 3,
  createdAt: at(1),
  resolvedAt: null,
  sprintId: null,
  url: "",
  ...over,
});
const move = (issueKey: string, day: number, to: string, from = "To Do"): Transition => ({
  issueKey,
  at: at(day, 12),
  from,
  to,
});
const pull = (
  number: number,
  created: number,
  merged: number | null,
  over: Partial<PullRequest> = {},
): PullRequest => ({
  id: `a/b#${number}`,
  repo: "a/b",
  number,
  title: "",
  author: "ana",
  createdAt: at(created, 12),
  firstReviewAt: null,
  mergedAt: merged ? at(merged, 12) : null,
  closedAt: merged ? at(merged, 12) : null,
  additions: 10,
  deletions: 5,
  draft: false,
  issueKey: "A-1",
  url: "",
  ...over,
});
const activity = (pullId: string, over: Partial<PullActivity> = {}): PullActivity => ({
  pullId,
  readyAt: null,
  requests: [],
  reviews: [],
  comments: [],
  commits: [],
  ...over,
});
const review = (author: string, day: number, hour = 12): PullActivity["reviews"][number] => ({
  author,
  state: "commented",
  at: at(day, hour),
});

describe("workingDaysBetween", () => {
  it("skips weekends and counts fractions", () => {
    expect(workingDaysBetween(snap(), 1, at(9, 12), at(12, 6))).toBeCloseTo(0.75);
    expect(workingDaysBetween(snap(), 1, at(10), at(12))).toBe(0);
    expect(workingDaysBetween(snap(), 1, at(6), at(5))).toBe(0);
  });
  it("skips holidays and only that member's days off", () => {
    const s = snap({
      holidays: [{ day: d(6), name: "h" }],
      presence: [
        { memberId: 1, day: d(7), status: "sick" },
        { memberId: 1, day: d(8), status: "remote" },
      ],
    });
    expect(workingDaysBetween(s, 1, at(5), at(10))).toBeCloseTo(3);
    expect(workingDaysBetween(s, null, at(5), at(10))).toBeCloseTo(4);
  });
});

describe("issueFlows", () => {
  const base = {
    issues: [issue("A-1")],
    transitions: [move("A-1", 5, " in progress "), move("A-1", 7, "In Review"), move("A-1", 9, "done")],
  };
  it("falls back to review status without a PR", () => {
    const [f] = issueFlows(snap(base));
    expect([f!.devDays, f!.reviewDays, f!.cycleDays, f!.pull]).toEqual([2, 2, 4, null]);
  });
  it("uses first merged PR start and latest merge end, ignoring closed ones", () => {
    const [f] = issueFlows(
      snap({ ...base, pulls: [pull(1, 5, null, { closedAt: at(5, 13) }), pull(2, 6, 7), pull(3, 7, 8)] }),
    );
    expect([f!.devDays, f!.reviewDays, f!.pull!.number]).toEqual([1, 2, 3]);
  });
  it("leaves devDays null when the PR predates development", () => {
    expect(issueFlows(snap({ ...base, pulls: [pull(1, 2, 6)] }))[0]!.devDays).toBeNull();
  });
  it("does not treat a reopened issue as done", () => {
    const [f] = issueFlows(
      snap({
        issues: [issue("A-1", { status: "In Progress", statusCategory: "doing", resolvedAt: at(9) })],
        transitions: [...base.transitions, move("A-1", 12, "In Progress", "Done")],
      }),
      new Date(at(13, 12)),
    );
    expect([f!.doneAt, f!.cycleDays, f!.ageDays]).toEqual([null, null, 6]);
  });
  it("takes the last time it was finished, not a later done-to-done move", () => {
    const s = snap({
      ...base,
      transitions: [
        ...base.transitions,
        move("A-1", 12, "In Progress", "Done"),
        move("A-1", 13, "Done", "In Progress"),
        move("A-1", 15, "Done", "Done"),
      ],
    });
    expect(issueFlows(s)[0]!.doneAt).toBe(at(13, 12));
  });
  it("ends dev time when a draft is first ready for review, so draft days count", () => {
    // Opened as a draft Tue 6th, ready Wed 7th, merged Thu 8th.
    const [f] = issueFlows(snap({ ...base, pulls: [pull(1, 6, 8, { clockFrom: at(7, 12) })] }));
    expect([f!.devDays, f!.reviewDays]).toEqual([2, 1]);
  });
  it("has no dev time while the only linked pull request is a draft never ready", () => {
    const [f] = issueFlows(snap({ ...base, pulls: [pull(1, 6, null, { draft: true, neverReady: true })] }));
    expect(f!.devDays).toBeNull();
  });
  it("ends dev time at the first ready pull request, not a never-ready draft", () => {
    const [f] = issueFlows(
      snap({ ...base, pulls: [pull(1, 6, null, { draft: true, neverReady: true }), pull(2, 7, 8)] }),
    );
    expect(f!.devDays).toBe(2);
  });
  it("ends dev time at the earlier ready time when the later-created pull request is ready first", () => {
    const [f] = issueFlows(
      snap({
        ...base,
        pulls: [pull(1, 6, 9, { draft: true, clockFrom: at(8, 12) }), pull(2, 7, 8)],
      }),
    );
    expect(f!.devDays).toBe(2);
  });
});

describe("aggregates", () => {
  const s = snap({
    issues: [issue("A-1"), issue("A-2", { estimate: 5 })],
    transitions: [
      move("A-1", 5, "In Progress"),
      move("A-1", 7, "Done"),
      move("A-2", 12, "In Progress"),
      move("A-2", 16, "Done"),
    ],
    pulls: [pull(1, 5, 6, { firstReviewAt: at(5, 18) })],
    presence: [
      { memberId: 1, day: d(8), status: "vacation" },
      { memberId: 1, day: d(5), status: "office" },
    ],
  });
  it("interpolates percentiles and ignores nulls", () => {
    expect(dist([null, 4, 2])).toEqual({ n: 2, median: 3, p85: 3.7 });
    expect(dist([null])).toEqual({ n: 0, median: null, p85: null });
  });
  it("computes member stats up to today", () => {
    const [m] = memberStats(s, d(5), d(30), new Date(at(16, 18)), [
      activity("a/b#1", { reviews: [review("bob", 5, 18)] }),
    ]);
    expect([
      m!.doneIssues,
      m!.donePoints,
      m!.availableDays,
      m!.pointsPerDay,
      m!.mergedPulls,
      m!.medianPullSize,
    ]).toEqual([2, 8, 9, null, 1, 15]);
    expect(m!.firstReview.median).toBeCloseTo(0.25);
  });
  it("leaves merged pull requests unknown for someone with no GitHub login", () => {
    const bo = {
      id: 2,
      name: "Bo",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: "j2",
      githubLogin: null,
      active: true,
    };
    const stats = memberStats({ ...s, members: [...s.members, bo] }, d(5), d(30), new Date(at(16, 18)));
    expect(stats.map((x) => x.mergedPulls)).toEqual([1, null]);
    expect(dist(stats.map((x) => x.mergedPulls)).median).toBe(1);
    const cy = { ...s.members[0]!, githubLogin: "Cy" };
    expect(memberStats({ ...s, members: [cy] }, d(5), d(30), new Date(at(16, 18)))[0]!.mergedPulls).toBe(0);
  });
  it("leaves merged pull requests unknown until GitHub has been read", () => {
    const now = new Date(at(16, 18));
    const unsynced = { ...s, pulls: [] };
    expect(memberStats(unsynced, d(5), d(30), now)[0]!.mergedPulls).toBeNull();
    const synced = { ...unsynced, settings: { ...s.settings, githubSyncedDays: 90 } };
    expect(memberStats(synced, d(5), d(30), now)[0]!.mergedPulls).toBe(0);
  });
  it("leaves finished work unknown for someone with no Jira account", () => {
    const bo = {
      id: 2,
      name: "Bo",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    };
    const stats = memberStats({ ...s, members: [...s.members, bo] }, d(5), d(30), new Date(at(16, 18)));
    expect(stats.map((x) => x.doneIssues)).toEqual([2, null]);
    expect(stats.map((x) => x.donePoints)).toEqual([8, null]);
    expect(dist(stats.map((x) => x.doneIssues)).median).toBe(2);
    expect(dist(stats.map((x) => x.donePoints)).median).toBe(8);
  });
  it("does not count days before a new hire's first trace", () => {
    const stats = (presence: Snapshot["presence"]) =>
      memberStats(snap({ presence }), d(5), d(16), new Date(at(16, 18)))[0]!.availableDays;
    expect(stats([{ memberId: 1, day: d(14), status: "office" }])).toBe(3);
    expect(stats([])).toBe(10);
  });
  it("divides only by days inside the Jira history", () => {
    const short = snap({
      issues: [issue("A-1"), issue("A-2"), issue("A-3"), issue("A-4")],
      transitions: [
        move("A-1", 19, "In Progress"),
        move("A-1", 20, "Done"),
        move("A-2", 20, "In Progress"),
        move("A-2", 21, "Done"),
        move("A-3", 21, "In Progress"),
        move("A-3", 22, "Done"),
        move("A-4", 6, "In Progress"),
        move("A-4", 7, "Done"),
      ],
      presence: [{ memberId: 1, day: d(5), status: "office" }],
    });
    const [m] = memberStats(
      { ...short, settings: { ...short.settings, jiraSyncedDays: 12 } },
      d(5),
      d(30),
      new Date(at(30, 18)),
    );
    expect([m!.donePoints, m!.availableDays, m!.pointsPerDay]).toEqual([12, 10, 0.9]);
  });
  it("counts presence", () => {
    const [p] = presenceCounts(s, d(5), d(11));
    expect([p!.counts.office, p!.counts.vacation, p!.unmarked, p!.workingDays]).toEqual([1, 1, 3, 5]);
  });
  it("builds weekly trend and size table", () => {
    expect(weeklyTrend(s, d(5), d(25)).map((w) => [w.weekStart, w.points])).toEqual([
      [d(5), 3],
      [d(12), 5],
      [d(19), 0],
    ]);
    const sunday = snap({ settings: { ...s.settings, workWeek: [4, 0, 1, 2, 3] } });
    expect(weeklyTrend(sunday, d(5), d(5))[0]!.weekStart).toBe(d(4));
    expect(sizeTable(s, d(1), d(30)).map((r) => [r.points, r.cycle.n])).toEqual([
      [3, 1],
      [5, 1],
    ]);
  });
  it("gives weeks wholly before the Jira history no column", () => {
    const short = { ...s, settings: { ...s.settings, jiraSyncedDays: 21 } }; // kept: 5 to 25 Jan
    expect(weeklyTrend(short, "2025-12-22", d(25)).map((w) => w.weekStart)).toEqual([d(5), d(12), d(19)]);
    const cut = { ...s, settings: { ...s.settings, jiraSyncedDays: 13 } }; // kept: from 13 Jan, inside the week of the 12th
    expect(weeklyTrend(cut, d(5), d(25)).map((w) => w.weekStart)).toEqual([d(12), d(19)]);
  });
});

describe("first review", () => {
  const now = new Date(at(16, 18));
  // Opened Mon 5th 12:00, reviewed as a draft Mon 18:00, ready Tue 6th 12:00, reviewed Wed 7th 12:00.
  const s = snap({ pulls: [pull(1, 5, 8, { firstReviewAt: at(5, 18) })] });
  const first = (acts: PullActivity[]) => memberStats(s, d(5), d(30), now, acts)[0]!.firstReview;

  it("counts from ready for review, not from a review on the draft", () => {
    const acts = [activity("a/b#1", { readyAt: at(6, 12), reviews: [review("bob", 5, 18), review("bob", 7)] })];
    expect(first(acts)).toMatchObject({ n: 1, median: 1 });
  });
  it("has none when the only review came on the draft", () => {
    const acts = [activity("a/b#1", { readyAt: at(6, 12), reviews: [review("bob", 5, 18)] })];
    expect(first(acts)).toMatchObject({ n: 0, median: null });
  });
  it("ignores the author's own review", () => {
    const acts = [activity("a/b#1", { readyAt: at(6, 12), reviews: [review("ana", 7)] })];
    expect(first(acts)).toMatchObject({ n: 0 });
  });
  it("counts from creation when there was no ready time", () => {
    expect(first([activity("a/b#1", { reviews: [review("bob", 5, 18)] })]).median).toBeCloseTo(0.25);
  });
  it("has none without activity", () => {
    expect(first([])).toMatchObject({ n: 0, median: null });
  });
});

describe("work that never had a move into In progress", () => {
  const now = new Date(at(9, 12));
  const s = snap({
    issues: [
      issue("A-1", { status: "In Progress", statusCategory: "doing", createdAt: at(5) }),
      issue("A-2", { status: "In Review", statusCategory: "doing" }),
    ],
    transitions: [move("A-2", 7, "In Review")],
  });
  it("shows on the person page, the team table and the standup", () => {
    const [m] = memberStats(s, d(5), d(11), now);
    expect(m!.inProgress.map((f) => f.issue.key)).toEqual(["A-1", "A-2"]);
    const rows = todayPeople(s, now).find((p) => p.member?.id === s.members[0]!.id)!.rows;
    // In review sorts before in progress on Today.
    expect(rows.map((r) => r.ticket)).toEqual(["A-2", "A-1"]);
    expect(standup(s, now).rows[0]!.now.map((f) => f.issue.key)).toEqual(["A-1", "A-2"]);
  });
  it("ages from creation when the start was never recorded, and has no development time", () => {
    const [a1, a2] = memberStats(s, d(5), d(11), now)[0]!.inProgress;
    expect(a1!.devStartedAt).toBe(at(5));
    expect(a1!.ageDays).toBeCloseTo(4.5);
    expect(a2!.ageDays).toBeCloseTo(2);
    expect([a2!.devStartedAt, a2!.devDays, a2!.cycleDays]).toEqual([null, null, null]);
  });
  it("ages from creation for a ticket created In progress and moved to In review", () => {
    const created = snap({
      issues: [issue("A-3", { status: "In Review", statusCategory: "doing", createdAt: at(5) })],
      transitions: [move("A-3", 7, "In Review", "In Progress")],
    });
    const [f] = issueFlows(created, now);
    expect(f!.devStartedAt).toBe(at(5));
    expect(f!.ageDays).toBeCloseTo(4.5);
  });
  it("leaves out a ticket in To Do with no moves", () => {
    const todo = snap({ issues: [issue("A-4", { status: "To Do", statusCategory: "todo" })] });
    expect(issueFlows(todo, now)).toEqual([]);
  });
});

describe("unlistedStatuses", () => {
  const doing = (status: string, over: Partial<Issue> = {}) =>
    issue("A-1", { status, statusCategory: "doing", ...over });

  it("names an under-way status that no stage lists", () => {
    expect(unlistedStatuses(snap({ issues: [doing("Testing")] }))).toEqual([{ status: "Testing", tickets: 1 }]);
  });
  it("ignores statuses listed in any stage, whatever the case and spaces", () => {
    const issues = [doing("In Progress"), doing(" in review "), doing("BLOCKED")];
    expect(unlistedStatuses(snap({ issues }))).toEqual([]);
  });
  it("ignores To Do and Backlog tickets", () => {
    const issues = [
      issue("A-2", { status: "To Do", statusCategory: "todo" }),
      issue("A-3", { status: "Backlog", statusCategory: "todo" }),
    ];
    expect(unlistedStatuses(snap({ issues }))).toEqual([]);
  });
  it("ignores finished tickets, by category or by a done status", () => {
    const s = snap({
      issues: [issue("A-4", { status: "Testing", statusCategory: "done" }), doing("Released")],
      settings: { ...snap().settings, doneStatuses: ["Done", "Released"] },
    });
    expect(unlistedStatuses(s)).toEqual([]);
  });
  it("groups one status written in different cases and spacings", () => {
    const issues = [doing("Testing"), doing("testing "), doing("TESTING")];
    expect(unlistedStatuses(snap({ issues }))).toEqual([{ status: "Testing", tickets: 3 }]);
  });
  it("sorts several unlisted statuses by name", () => {
    const issues = [doing("Testing"), doing("QA"), doing("Acceptance")];
    expect(unlistedStatuses(snap({ issues })).map((u) => u.status)).toEqual(["Acceptance", "QA", "Testing"]);
  });
  it("stops naming a status once a stage lists it", () => {
    const s = snap({
      issues: [doing("Testing")],
      settings: { ...snap().settings, reviewStatuses: ["In Review", "Testing"] },
    });
    expect(unlistedStatuses(s)).toEqual([]);
  });
  it("returns nothing without issues", () => {
    expect(unlistedStatuses(snap())).toEqual([]);
  });
});
