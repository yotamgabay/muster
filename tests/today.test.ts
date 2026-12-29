import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Burndown } from "@/components/charts";
import { awayAhead, burndown, needsYou, plural, reviewStat, todayPeople, workItems } from "@/lib/brief";
import { issueFlows, overdue, usualDays } from "@/lib/metrics";
import type { Issue, IssueFlow, Member, PullRequest, Snapshot, Transition } from "@/lib/types";

/** January 2026: the 5th is a Monday. */
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
const day = (d: number) => `2026-01-${String(d).padStart(2, "0")}`;
const member = (id: number, name: string): Member => ({
  id,
  name,
  role: "",
  groupName: "",
  focus: 100,
  jiraAccountId: `j${id}`,
  githubLogin: `g${id}`,
  active: true,
});
const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: "Thing",
  type: "Story",
  status: "In Progress",
  statusCategory: "doing",
  assigneeId: "j1",
  points: null,
  estimate: 1,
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
});
const now = new Date(2026, 0, 7, 10);
const pull = (n: number, over: Partial<PullRequest>): PullRequest => ({
  id: `a/b#${n}`,
  repo: "a/b",
  number: n,
  title: "Add login",
  author: "g1",
  createdAt: at(5),
  firstReviewAt: null,
  mergedAt: null,
  closedAt: null,
  additions: 1,
  deletions: 1,
  draft: false,
  issueKey: null,
  url: `u/pr${n}`,
  ...over,
});

/** Three quick finished one-point tasks, so the usual time for one point is known. */
const usual = (): Issue[] =>
  ["S-1", "S-2", "S-3"].map((key) =>
    issue(key, { status: "Done", statusCategory: "done", assigneeId: "j2", resolvedAt: at(5, 17) }),
  );
const usualMoves: Transition[] = ["S-1", "S-2", "S-3"].flatMap((issueKey) => [
  { issueKey, at: at(5, 9), from: "To Do", to: "In Progress" },
  { issueKey, at: at(5, 17), from: "In Progress", to: "Done" },
]);

it("gives the usual limit that overdue uses, and how many finished tasks it rests on", () => {
  const s = base({
    issues: [...usual(), issue("A-1", { url: "u/A-1" })],
    transitions: [...usualMoves, { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" }],
  });
  const flows = issueFlows(s, now);
  const limit = usualDays(s, flows, day(7));
  const one = limit(issue("A-1", { estimate: 1 }));
  expect(one.n).toBe(3);
  expect(one.usual).not.toBeNull();
  expect(limit(issue("A-1", { estimate: null }))).toEqual({ usual: null, n: 0 });
  const [slow] = overdue(s, flows, day(7));
  expect(slow?.usual).toBe(one.usual);
});

it("marks each attention item with its kind, and counts a blocked-and-slow task once", () => {
  const s = base({
    settings: { ...base().settings, devStatuses: ["In Progress", "Blocked"] },
    sprints: [{ id: 1, name: "S1", state: "active", startAt: null, endAt: null }],
    issues: [...usual(), issue("A-1", { status: "Blocked", sprintId: 1 })],
    transitions: [
      ...usualMoves,
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(5), from: "In Progress", to: "Blocked" },
    ],
  });
  const items = needsYou(s, now);
  expect(items.map((i) => [i.kind, i.title])).toEqual([["blocked", "A-1 Thing"]]);
  const lone = base({ members: [member(1, "Ana Lee"), member(2, "Bo Ek"), member(3, "Cy Fox")], presence: [] });
  expect(needsYou(lone, now).map((i) => i.kind)).toEqual(["unmarked"]);
});

it("lists each active person once in name order", () => {
  const s = base({
    members: [member(3, "Cy Fox"), member(1, "Ana Lee"), { ...member(2, "Bo Ek"), active: false }, member(4, "Di Gu")],
    presence: [],
  });
  const people = todayPeople(s, now);
  expect(people.map((p) => p.member?.id)).toEqual([1, 3, 4]);
});

it("gives every under-way ticket its own row, blocked then in review, in progress and done, and only the done work since the last working day", () => {
  const s = base({
    settings: { ...base().settings, reviewStatuses: ["In Review"] },
    issues: [
      issue("A-1", { url: "u/A-1" }),
      issue("A-2", { status: "Blocked", url: "u/A-2" }),
      issue("A-3", { status: "In Review", url: "u/A-3" }),
      issue("A-4", { status: "Done", statusCategory: "done", url: "u/A-4" }),
      issue("A-5", { status: "Done", statusCategory: "done", url: "u/A-5" }),
    ],
    transitions: [
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-2", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-2", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-3", at: at(2), from: "To Do", to: "In Progress" },
      { issueKey: "A-3", at: at(3), from: "In Progress", to: "In Review" },
      { issueKey: "A-4", at: at(5), from: "To Do", to: "In Progress" },
      { issueKey: "A-4", at: at(6, 17), from: "In Progress", to: "Done" },
      { issueKey: "A-5", at: at(5), from: "To Do", to: "In Progress" },
      { issueKey: "A-5", at: at(5, 17), from: "In Progress", to: "Done" },
    ],
  });
  const ana = todayPeople(s, now).find((p) => p.member?.id === 1)!;
  expect(ana.rows.map((r) => [r.ticket, r.state])).toEqual([
    ["A-2", "blocked"],
    ["A-3", "review"],
    ["A-1", "progress"],
    ["A-4", "done"],
  ]);
});

it("puts blocked work with no active owner under no member", () => {
  const s = base({
    members: [member(1, "Ana Lee"), member(2, "Bo Ek"), { ...member(3, "Cy Fox"), active: false }],
    issues: [
      issue("A-1", { url: "u/A-1" }),
      issue("A-2", { status: "Blocked", url: "u/A-2" }),
      issue("A-3", { status: "Blocked", assigneeId: null, url: "u/A-3" }),
      issue("A-4", { status: "Blocked", assigneeId: "j3", url: "u/A-4" }),
    ],
    transitions: [
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-2", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-2", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-3", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-4", at: at(5), from: "In Progress", to: "Blocked" },
    ],
  });
  const people = todayPeople(s, now);
  expect(people.map((p) => p.member?.name ?? null)).toEqual(["Ana Lee", "Bo Ek", null]);
  expect(people[2]!.rows.map((r) => r.ticket)).toEqual(["A-3", "A-4"]);
});

it("marks a slow row, and puts a waiting pull request on its ticket row or on a row under its author", () => {
  const s = base({
    issues: [...usual(), issue("A-1", { url: "u/A-1" })],
    transitions: [...usualMoves, { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" }],
    pulls: [pull(1, { issueKey: "A-1" }), pull(2, { author: "g2", title: "Add logout" })],
  });
  const people = todayPeople(s, now);
  const ana = people.find((p) => p.member?.id === 1)!;
  expect(ana.rows[0]).toMatchObject({ ticket: "A-1", over: true, wait: { href: "u/pr1" } });
  const bo = people.find((p) => p.member?.id === 2)!;
  expect(bo.rows).toEqual([
    expect.objectContaining({ ticket: null, title: "Add logout", state: "review", wait: null }),
  ]);
});

it("says similar work takes less than a day, not 0.0 days, when it takes only minutes", () => {
  const quickEnd = new Date(2026, 0, 5, 9, 10).toISOString();
  const quick = ["S-1", "S-2", "S-3"].map((key) =>
    issue(key, { status: "Done", statusCategory: "done", assigneeId: "j2", resolvedAt: quickEnd }),
  );
  const quickMoves: Transition[] = ["S-1", "S-2", "S-3"].flatMap((issueKey) => [
    { issueKey, at: at(5, 9), from: "To Do", to: "In Progress" },
    { issueKey, at: quickEnd, from: "In Progress", to: "Done" },
  ]);
  const s = base({
    issues: [...quick, issue("A-1", { url: "u/A-1" })],
    transitions: [...quickMoves, { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" }],
  });
  const slow = needsYou(s, now).find((i) => i.kind === "slow");
  expect(slow?.detail).toContain("Similar work takes less than a day.");
});

it("puts a waiting pull request from an unmatched author under no member", () => {
  const s = base({
    members: [
      member(1, "Ana Lee"),
      { ...member(2, "Bo Ek"), githubLogin: null },
      { ...member(3, "Cy Fox"), active: false },
    ],
    pulls: [
      pull(1, { author: "outsider", title: "Outsider change" }),
      pull(2, { author: "g2" }),
      pull(3, { author: "g3" }),
      pull(4, { author: "G1" }),
    ],
  });
  const people = todayPeople(s, now);
  expect(people.map((p) => p.member?.id ?? null)).toEqual([1, 2, null]);
  const none = people.find((p) => p.member === null)!;
  expect(none.rows).toEqual([
    expect.objectContaining({ id: "pull:a/b#1", ticket: null, state: "review", days: expect.closeTo(2, 1) }),
    expect.objectContaining({ id: "pull:a/b#2", ticket: null, state: "review", days: expect.closeTo(2, 1) }),
    expect.objectContaining({ id: "pull:a/b#3", ticket: null, state: "review", days: expect.closeTo(2, 1) }),
  ]);
  expect(people[0]!.rows.map((r) => r.id)).toEqual(["pull:a/b#4"]);
  expect(people[1]!.rows).toEqual([]);
  const item = workItems(s, now).find((w) => w.title === "Outsider change");
  expect(item).toMatchObject({ kind: "review" });
  expect(item?.who).toBeUndefined();
});

it("marks the ticket row for an outsider's pull request without adding a No owner entry", () => {
  const s = base({
    issues: [...usual(), issue("A-1", { url: "u/A-1" })],
    transitions: [...usualMoves, { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" }],
    pulls: [pull(1, { author: "outsider", issueKey: "A-1", url: "u/pr1" })],
  });
  const people = todayPeople(s, now);
  expect(people.some((p) => p.member === null)).toBe(false);
  const ana = people.find((p) => p.member?.id === 1)!;
  expect(ana.rows[0]).toMatchObject({ ticket: "A-1", wait: { days: expect.closeTo(2, 1), href: "u/pr1" } });
});

it("leaves out an outsider's draft, reviewed, merged, closed and fresh pull requests", () => {
  const s = base({
    pulls: [
      pull(1, { author: "outsider", draft: true }),
      pull(2, { author: "outsider", firstReviewAt: at(6) }),
      pull(3, { author: "outsider", mergedAt: at(6) }),
      pull(4, { author: "outsider", closedAt: at(6) }),
      pull(5, { author: "outsider", createdAt: at(7, 9) }),
    ],
  });
  expect(todayPeople(s, now).some((p) => p.member === null)).toBe(false);
  expect(workItems(s, now)).toEqual([]);
});

it("lists who is away in the coming week by their days, never the office or remote", () => {
  const s = base({
    presence: [
      { memberId: 1, day: day(8), status: "vacation" },
      { memberId: 1, day: day(9), status: "vacation" },
      { memberId: 2, day: day(7), status: "sick" },
      { memberId: 3, day: day(7), status: "office" },
      ...Array.from({ length: 12 }, (_, i) => ({ memberId: 3, day: day(12 + i), status: "other" as const })),
    ],
  });
  const away = awayAhead(s, day(7));
  expect(away.map((a) => [a.member.name, a.from, a.to])).toEqual([
    ["Ana Lee", day(8), day(9)],
    ["Bo Ek", day(7), day(7)],
    ["Cy Fox", day(12), day(23)],
  ]);
});

it("says what the Team page's review median counts, in words that match the number", () => {
  const source = readFileSync(new URL("../src/app/team/page.tsx", import.meta.url), "utf8");
  // The "$" and "{" are joined so this test string is not itself a template placeholder.
  expect(source).toContain("`Median of $" + '{plural(review.n, "ticket")} in the last 4 weeks`');
  expect(plural(34, "ticket")).toBe("34 tickets");
  expect(plural(1, "ticket")).toBe("1 ticket");
});

it("gives the review time with how many reviews it rests on, and nothing with no reviews", () => {
  const s = base();
  expect(reviewStat(s, [], now)).toBeNull();
  const done = (key: string, doneAt: string, reviewDays: number): IssueFlow => ({
    issue: issue(key),
    memberId: 1,
    pull: null,
    devStartedAt: null,
    startedAt: null,
    blockedSince: null,
    doneAt,
    devDays: null,
    reviewDays,
    cycleDays: 2,
    ageDays: null,
  });
  const stat = reviewStat(s, [done("A-1", at(5), 1), done("A-2", at(6), 3)], now);
  expect(stat).not.toBeNull();
  expect(stat!.n).toBe(2);
  expect(stat!.now).toBe(2);
});

it("draws the burndown from the sprint's dates, with the ideal line reaching zero at the end", () => {
  const sprint = {
    id: 1,
    name: "S1",
    state: "active" as const,
    startAt: new Date(2026, 0, 5).toISOString(),
    endAt: new Date(2026, 0, 9, 17).toISOString(),
  };
  const s = base({
    sprints: [sprint],
    issues: [
      issue("A-1", { estimate: 3, sprintId: 1, status: "Done", statusCategory: "done" }),
      issue("A-2", { estimate: 2, sprintId: 1 }),
    ],
    transitions: [
      { issueKey: "A-1", at: at(5, 9), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(6, 10), from: "In Progress", to: "Done" },
    ],
  });
  const chart = burndown(s, sprint, now);
  expect(chart).not.toBeNull();
  expect(chart!.total).toBe(5);
  expect(chart!.actual[0]).toBe(5);
  expect(chart!.actual).toEqual([5, 5, 2, 2]);
  expect(chart!.ideal.at(-1)).toBe(0);
  expect(chart!.ideal).toHaveLength(chart!.days.length + 1);
  expect(burndown(s, { ...sprint, startAt: null }, now)).toBeNull();
  expect(burndown(base({ sprints: [sprint] }), sprint, now)).toBeNull();
});

it("shows the burndown without a projected carry-over paragraph", () => {
  const html = renderToStaticMarkup(
    createElement(Burndown, { total: 10, ideal: [10, 5, 0], actual: [10, 8, 8], carry: 3, unit: "tickets" }),
  );
  expect(html).not.toContain("Projected carry-over:");
  expect(html).toContain("projected carry-over 3");
});
