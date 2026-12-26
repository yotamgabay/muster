import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { StatCards, TeamTable } from "@/app/today";
import { burndown, needsYou, reviewStat, stuckCount, type TeamRow, teamRows } from "@/lib/brief";
import { type ActiveFlow, issueFlows, overdue, usualDays } from "@/lib/metrics";
import type { Issue, IssueFlow, Member, Snapshot, Transition } from "@/lib/types";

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
    llmUrl: "",
    summaryModel: "",
    wordsModel: "fast",
  },
  ...over,
});
const now = new Date(2026, 0, 7, 10);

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
  const one = limit(1);
  expect(one.n).toBe(3);
  expect(one.usual).not.toBeNull();
  expect(limit(null)).toEqual({ usual: null, n: 0 });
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
  expect(stuckCount(s, now)).toBe(1);
  const items = needsYou(s, null, now);
  expect(items.map((i) => [i.kind, i.title])).toEqual([["blocked", "A-1 Thing"]]);
  const lone = base({ members: [member(1, "Ana Lee"), member(2, "Bo Ek"), member(3, "Cy Fox")], presence: [] });
  expect(needsYou(lone, null, now).map((i) => i.kind)).toEqual(["unmarked"]);
});

it("returns every active person once, in order, with the task furthest past its usual time", () => {
  const s = base({
    members: [member(1, "Ana Lee"), member(2, "Bo Ek"), { ...member(3, "Cy Fox"), active: false }, member(4, "Di Gu")],
    issues: [
      ...usual(),
      issue("A-1", { assigneeId: "j1", url: "u/A-1" }),
      issue("A-2", { assigneeId: "j1", url: "u/A-2" }),
    ],
    transitions: [
      ...usualMoves,
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-2", at: at(6), from: "To Do", to: "In Progress" },
    ],
  });
  const rows = teamRows(s, now);
  expect(rows.map((r) => r.member.id)).toEqual([1, 2, 4]);
  const [ana, bo] = rows;
  expect(ana?.task?.issue.key).toBe("A-1");
  expect(ana?.more).toBe(1);
  expect(ana?.over).toBe(true);
  expect(bo?.task).toBeNull();
  expect(bo?.more).toBe(0);
  expect(bo?.over).toBe(false);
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
      issue("A-1", { points: 3, sprintId: 1, status: "Done", statusCategory: "done" }),
      issue("A-2", { points: 2, sprintId: 1 }),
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

it("gives the review time with how many reviews it rests on, and nothing with no reviews", () => {
  const s = base();
  expect(reviewStat(s, [], now)).toBeNull();
  const done = (key: string, doneAt: string, reviewDays: number): IssueFlow => ({
    issue: issue(key),
    memberId: 1,
    pull: null,
    devStartedAt: null,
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

it("keeps the Today page's words and layout hooks in its source", () => {
  const source = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
  const parts = source + readFileSync(new URL("../src/app/today.tsx", import.meta.url), "utf8");
  for (const text of ["Record meeting", "/meetings?new=1", "Needs attention", "Away soon", "rounded-none"]) {
    expect(parts).toContain(text);
  }
  expect(source).not.toContain("h-28");
});

const task = (over: Partial<ActiveFlow> = {}): ActiveFlow => ({
  issue: issue("A-1", { summary: "Thing", url: "u/A-1" }),
  memberId: 1,
  pull: null,
  devStartedAt: null,
  doneAt: null,
  devDays: null,
  reviewDays: null,
  cycleDays: null,
  ageDays: 6,
  ...over,
});
const row = (over: Partial<TeamRow> = {}): TeamRow => ({
  member: member(1, "Ana Lee"),
  status: "office",
  task: null,
  more: 0,
  usual: null,
  n: 0,
  over: false,
  ...over,
});

it("draws the time-on-task bar in the review colour only when over", () => {
  const over = renderToStaticMarkup(
    createElement(TeamTable, { rows: [row({ task: task(), usual: 4, n: 12, over: true })], work: true }),
  );
  expect(over).toContain("bg-review");
  expect(over).toContain("similar work usually takes up to 4.0 days (12 finished)");
  const fine = renderToStaticMarkup(
    createElement(TeamTable, { rows: [row({ task: task({ ageDays: 1 }), usual: 4, n: 12 })], work: true }),
  );
  expect(fine).not.toContain("bg-review");
  expect(fine).toContain("The tick: 85%");
});

it("shows only the first two columns, and no task, without Jira", () => {
  const html = renderToStaticMarkup(createElement(TeamTable, { rows: [row()], work: false }));
  expect(html).toContain("Where");
  expect(html).not.toContain("Time on it");
});

it("renders a stat card only where it has data", () => {
  const one = renderToStaticMarkup(
    createElement(StatCards, { cards: [null, { tone: "brand", value: "2", label: "in today of 3" }, null] }),
  );
  expect(one.match(/<li/g)).toHaveLength(1);
  expect(one).toContain("rounded-none");
  expect(renderToStaticMarkup(createElement(StatCards, { cards: [null, null] }))).toBe("");
});
