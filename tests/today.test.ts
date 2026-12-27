import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AttentionList, TeamTable } from "@/app/today";
import { Burndown } from "@/components/charts";
import { type Attention, burndown, needsYou, plural, reviewStat, type TeamRow, teamRows, unsaid } from "@/lib/brief";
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
    llmModel: "",
    estimateField: { id: "customfield_9", name: "Estimate" },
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
  expect(ana?.others.map((f) => f.issue.key)).toEqual(["A-2"]);
  expect(ana?.over).toBe(true);
  expect(bo?.task).toBeNull();
  expect(bo?.others).toEqual([]);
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

it("gives the review time with how many reviews it rests on, and nothing with no reviews", () => {
  const s = base();
  expect(reviewStat(s, [], now)).toBeNull();
  const done = (key: string, doneAt: string, reviewDays: number): IssueFlow => ({
    issue: issue(key),
    memberId: 1,
    pull: null,
    devStartedAt: null,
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

it("keeps the Today page's words and layout hooks in its source", () => {
  const source = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
  const parts = source + readFileSync(new URL("../src/app/today.tsx", import.meta.url), "utf8");
  for (const text of ["Record meeting", "/meetings?new=1", "Needs attention"]) {
    expect(parts).toContain(text);
  }
  expect(source).not.toContain("h-28");
});

it("counts Today's sprint card without story points", () => {
  const source = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
  expect(source).toContain("planSprint(s,");
  expect(source).toContain("sizing(s)");
  expect(source).toContain("burndown(s,");
  expect(source).not.toContain("withoutPoints");
});

it("says what the Team page's review median counts, in words that match the number", () => {
  const source = readFileSync(new URL("../src/app/team/page.tsx", import.meta.url), "utf8");
  // The "$" and "{" are joined so this test string is not itself a template placeholder.
  expect(source).toContain("`Median of $" + '{plural(review.n, "ticket")} in the last 4 weeks`');
  expect(plural(34, "ticket")).toBe("34 tickets");
  expect(plural(1, "ticket")).toBe("1 ticket");
});

it("keeps Today's right column to the sprint panel, with the burndown folded and no away list or typical ticket", () => {
  const source = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
  expect(source).not.toContain("Away soon");
  expect(source).not.toContain("Typical ticket");
  expect(source).toContain("needsYou(s, null");
  expect(source).toMatch(/<details className="mt-3">\s*<summary[^>]*>Burndown<\/summary>[\s\S]*<Burndown/);
});

const task = (over: Partial<ActiveFlow> = {}): ActiveFlow => ({
  issue: issue("A-1", { summary: "Thing", url: "u/A-1" }),
  memberId: 1,
  pull: null,
  devStartedAt: null,
  blockedSince: null,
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
  others: [],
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

it("shows only the Person column without Jira", () => {
  const html = renderToStaticMarkup(createElement(TeamTable, { rows: [row()], work: false }));
  expect(html).toContain("Person</th>");
  expect(html).not.toContain("Where");
  expect(html).not.toContain("Time</th>");
  expect(html).not.toContain("Ticket");
});

it("has Person, Ticket and Time columns only, with the summary only in the key's title", () => {
  const html = renderToStaticMarkup(createElement(TeamTable, { rows: [row({ task: task() })], work: true }));
  expect(html).toContain("Person</th>");
  expect(html).toContain("Ticket");
  expect(html).toContain("Time</th>");
  expect(html).not.toContain("Where</th>");
  expect(html).not.toContain("Title</th>");
  expect(html).toContain('title="Thing"');
  expect(html).not.toContain("min-w-[680px]");
});

it("shows where each person is as a badge on the avatar, with the label for leave", () => {
  const vacation = renderToStaticMarkup(createElement(TeamTable, { rows: [row({ status: "vacation" })], work: false }));
  expect(vacation).toContain('aria-label="Vacation"');
  expect(vacation).toContain(">Vacation</span>");
  const office = renderToStaticMarkup(createElement(TeamTable, { rows: [row()], work: false }));
  expect(office).toContain('aria-label="Office"');
  expect(office).not.toContain(">Office</span>");
  const unmarked = renderToStaticMarkup(createElement(TeamTable, { rows: [row({ status: null })], work: false }));
  expect(unmarked).toContain('aria-label="Not marked"');
  const off = renderToStaticMarkup(
    createElement(TeamTable, { rows: [row({ status: null })], work: false, where: false }),
  );
  expect(off).not.toContain("Not marked");
  expect(off).not.toContain('role="img"');
});

it("says No ticket for a person with nothing under way", () => {
  const none = renderToStaticMarkup(createElement(TeamTable, { rows: [row()], work: true }));
  expect(none).toContain("No ticket");
  expect(none).toContain('colSpan="2"');
});

it("draws a lone short wait at its true length, on a scale of at least a working week", () => {
  const item: Attention = {
    kind: "blocked",
    title: "A-1 Thing",
    detail: "",
    href: "u/A-1",
    external: true,
    who: "Ana Lee",
    days: 2,
  };
  const html = renderToStaticMarkup(createElement(AttentionList, { items: [item] }));
  expect(html).toContain("width:40%");
  expect(html).not.toContain("width:100%");
});

it("shows a blocked item as one line: initials, name, chip, days and an arrow, not its sentence", () => {
  const item: Attention = {
    kind: "blocked",
    title: "A-1 Thing",
    detail: "Blocked for 2 days.",
    href: "u/A-1",
    external: true,
    who: "Ana Lee",
    days: 2,
  };
  const html = renderToStaticMarkup(createElement(AttentionList, { items: [item] }));
  expect(html).toContain('<span class="sr-only">Ana Lee</span>');
  expect(html).toContain(">Blocked</span>");
  expect(html).toContain(">2d</span>");
  expect(html).toContain('aria-label="Open ticket"');
  expect(html).not.toContain("Blocked for 2 days.");
});

it("shows no initials without a person, and no chip for a thin day", () => {
  const thin: Attention = { kind: "thin", title: "Only 1 of 3 in on Mon", detail: "", href: "/presence" };
  const html = renderToStaticMarkup(createElement(AttentionList, { items: [thin] }));
  expect(html).not.toContain("sr-only");
  expect(html).not.toContain("background-color");
  expect(html).not.toContain("rounded-md bg-sunk px-2");
});

it("names the person and the days for blocked, review and slow items, and no one for unassigned or inactive people", () => {
  const s = base({
    members: [member(1, "Ana Lee"), member(2, "Bo Ek"), { ...member(3, "Cy Fox"), active: false }],
    issues: [
      ...usual(),
      issue("A-1", { status: "Blocked", assigneeId: "j1" }),
      issue("A-2", { status: "Blocked", assigneeId: null }),
      issue("A-3", { status: "Blocked", assigneeId: "j3" }),
      issue("A-4", { assigneeId: "j1" }),
    ],
    transitions: [
      ...usualMoves,
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-2", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-2", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-3", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-3", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-4", at: at(1), from: "To Do", to: "In Progress" },
    ],
    pulls: [
      {
        id: "a/b#1",
        repo: "a/b",
        number: 1,
        title: "Add login",
        author: "G1",
        createdAt: at(5),
        firstReviewAt: null,
        mergedAt: null,
        closedAt: null,
        additions: 1,
        deletions: 1,
        draft: false,
        issueKey: null,
        url: "u/pr1",
      },
    ],
  });
  const items = needsYou(s, null, now);
  const a1 = items.find((i) => i.title === "A-1 Thing");
  // Working days carry the fraction of the day; only the page rounds them.
  expect(a1).toMatchObject({ kind: "blocked", who: "Ana Lee", days: expect.closeTo(2, 1) });
  expect(items.find((i) => i.title === "A-2 Thing")?.who).toBeUndefined();
  expect(items.find((i) => i.title === "A-3 Thing")?.who).toBeUndefined();
  expect(items.find((i) => i.title === "Add login")).toMatchObject({ kind: "review", who: "Ana Lee" });
  expect(items.find((i) => i.title === "Add login")?.days).toBeGreaterThan(0);
  const slow = items.find((i) => i.kind === "slow" && i.title === "A-4 Thing");
  expect(slow).toMatchObject({ who: "Ana Lee" });
  expect(slow?.days).toBeGreaterThan(0);
});

it("unfolds the other tasks in place, with the blocked one marked, and nothing without Jira", () => {
  const others = [
    task({ issue: issue("ORB-528", { summary: "First", url: "u/ORB-528" }), blockedSince: at(5) }),
    task({ issue: issue("ORB-529", { summary: "Second", url: "u/ORB-529" }) }),
  ];
  const html = renderToStaticMarkup(createElement(TeamTable, { rows: [row({ task: task(), others })], work: true }));
  expect(html).toContain("+2 more</summary>");
  expect(html).toContain("<details");
  expect(html).not.toContain("<details open");
  expect(html).toContain('href="u/ORB-528"');
  expect(html).toContain('href="u/ORB-529"');
  expect(html).toContain('title="First"');
  expect(html).toContain('title="Second"');
  expect(html.split("Blocked").length - 1).toBe(1);
  expect(html.split('href="/people/1"').length - 1).toBe(1);
  const none = renderToStaticMarkup(createElement(TeamTable, { rows: [row({ task: task() })], work: true }));
  expect(none).not.toContain("<details");
  const plain = renderToStaticMarkup(createElement(TeamTable, { rows: [row({ task: task(), others })], work: false }));
  expect(plain).not.toContain("ORB-528");
});

it("drops the presence badge on a day off, and the group headers span the three columns either way", () => {
  const rows = [row({ task: task(), usual: 4, n: 12 })];
  const groups = [{ name: "Web", members: [member(1, "Ana Lee")], here: 0, total: 1, title: "Web: 1 person" }];
  const off = renderToStaticMarkup(createElement(TeamTable, { rows, groups, work: true, where: false }));
  expect(off).not.toContain("Where</th>");
  expect(off).not.toContain("Not marked");
  expect(off).toContain("Ana Lee");
  expect(off).toContain("A-1");
  expect(off).toContain('colSpan="3"');
  const on = renderToStaticMarkup(createElement(TeamTable, { rows, groups, work: true }));
  expect(on).not.toContain("Where</th>");
  expect(on).toContain('aria-label="Office"');
  expect(on).toContain('colSpan="3"');
  const plain = renderToStaticMarkup(createElement(TeamTable, { rows, groups, work: false, where: false }));
  expect(plain).toContain('colSpan="1"');
  expect(plain).not.toContain("Where</th>");
});

it("leaves out a slow task the Team table already marks as over, and keeps the rest in order", () => {
  const item = (kind: Attention["kind"], title: string): Attention => ({ kind, title, detail: "", href: "x" });
  const items = [
    item("slow", "A-1 Thing"),
    item("slow", "A-9 Other"),
    item("blocked", "B-1 Stuck"),
    item("review", "Add login"),
    item("load", "Next work is unevenly spread"),
    item("thin", "Only 1 of 3 in on Mon"),
    item("unmarked", "2 people not marked today"),
  ];
  const rows = [row({ task: task(), over: true })];
  expect(unsaid(items, rows).map((x) => x.title)).toEqual([
    "A-9 Other",
    "B-1 Stuck",
    "Add login",
    "Next work is unevenly spread",
    "Only 1 of 3 in on Mon",
  ]);
  // A row that is not over keeps its slow item.
  expect(unsaid([item("slow", "A-1 Thing")], [row({ task: task() })]).map((x) => x.title)).toEqual(["A-1 Thing"]);
});

it("says nothing else needs you only when some items sit in other panels", () => {
  expect(renderToStaticMarkup(createElement(AttentionList, { items: [] }))).toContain("Nothing needs you right now");
  const hidden = renderToStaticMarkup(createElement(AttentionList, { items: [], hidden: true }));
  expect(hidden).toContain("Nothing else needs you right now");
  expect(hidden).not.toContain("Nothing needs you right now");
});

it("offers Mark today by the Team heading only when asked", () => {
  const on = renderToStaticMarkup(createElement(TeamTable, { rows: [row()], work: false, mark: true }));
  expect(on).toContain("Mark today");
  expect(on).toContain('href="/presence"');
  expect(renderToStaticMarkup(createElement(TeamTable, { rows: [row()], work: false }))).not.toContain("Mark today");
});

it("shows the burndown without a projected carry-over paragraph", () => {
  const html = renderToStaticMarkup(
    createElement(Burndown, { total: 10, ideal: [10, 5, 0], actual: [10, 8, 8], carry: 3, unit: "tickets" }),
  );
  expect(html).not.toContain("Projected carry-over:");
  expect(html).toContain("projected carry-over 3");
});
