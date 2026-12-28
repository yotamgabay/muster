import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TodayTable } from "@/app/today";
import { FinishedTable } from "@/components/charts";
import { reviewFrom, SourceMark } from "@/components/source";
import { Trends } from "@/components/trends";
import { type TodayPerson, type TodayRow, talkingPoints } from "@/lib/brief";
import { type ActiveFlow, issueFlows } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { type TrendPoint, trend } from "@/lib/trends";
import type { Issue, IssueFlow, Member, PullRequest, Snapshot, Transition } from "@/lib/types";

/** January 2026: the 5th is a Monday. */
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
const day = (d: number) => `2026-01-${String(d).padStart(2, "0")}`;
const count = (html: string, s: string) => html.split(s).length - 1;
const jiraMarks = (html: string) => count(html, 'aria-label="From Jira"');
const githubMarks = (html: string) => count(html, 'aria-label="From GitHub"');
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
  },
  ...over,
});
const now = new Date(2026, 0, 7, 10);

const flow = (over: Partial<ActiveFlow> = {}): ActiveFlow => ({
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
const todayRow = (over: Partial<TodayRow> = {}): TodayRow => ({
  id: "A-1",
  ticket: "A-1",
  title: "Thing",
  href: "u/A-1",
  state: "progress",
  days: 6,
  usual: null,
  n: 0,
  over: false,
  wait: null,
  ...over,
});
const people = (rows: TodayRow[]): TodayPerson[] => [{ member: member(1, "Ana Lee"), status: "office", rows }];

it("draws one mark per source, with a matching label and title", () => {
  const jira = renderToStaticMarkup(createElement(SourceMark, { from: "jira" }));
  expect(count(jira, "<svg")).toBe(1);
  expect(jira).toContain('aria-label="From Jira"');
  expect(jira).toContain("<title>From Jira</title>");
  const github = renderToStaticMarkup(createElement(SourceMark, { from: "github" }));
  expect(count(github, "<svg")).toBe(1);
  expect(github).toContain('aria-label="From GitHub"');
  expect(github).toContain("<title>From GitHub</title>");
  const both = renderToStaticMarkup(createElement(SourceMark, { from: "both" }));
  expect(count(both, "<svg")).toBe(2);
  expect(jiraMarks(both)).toBe(1);
  expect(githubMarks(both)).toBe(1);
});

it("joins every mark to the word before it with a word joiner, so a line break cannot strand it", () => {
  for (const from of ["jira", "github", "both"] as const) {
    const html = renderToStaticMarkup(createElement(SourceMark, { from }));
    expect(count(html, "\u2060<svg")).toBe(count(html, "<svg"));
  }
});

it("takes review figures from GitHub only where a linked pull request gave that figure a number", () => {
  const pull = { number: 1 } as unknown as PullRequest;
  expect(reviewFrom([], "devDays")).toBe("jira");
  expect(reviewFrom([flow({ devDays: 1 })], "devDays", "reviewDays")).toBe("jira");
  expect(reviewFrom([flow({ pull, devDays: 1 })], "reviewDays")).toBe("jira");
  expect(reviewFrom([flow({ pull, devDays: 1 })], "devDays")).toBe("both");
});

it("marks the Today table's ticket column once, with the Ticket header", () => {
  const html = renderToStaticMarkup(
    createElement(TodayTable, { people: people([todayRow({ usual: 2, n: 5 })]), work: true }),
  );
  expect(jiraMarks(html)).toBe(1);
  expect(html).toContain("Ticket");
  expect(html).not.toContain(">Task<");
  expect(githubMarks(html)).toBe(0);
  const plain = renderToStaticMarkup(createElement(TodayTable, { people: people([todayRow()]), work: false }));
  expect(jiraMarks(plain)).toBe(0);
});

it("marks a waiting pull request from GitHub, and blocked rows from Jira, and shows neither without work", () => {
  const waiting = todayRow({
    id: "pull:1",
    ticket: null,
    title: "Add login",
    href: "u/pr1",
    state: "review",
    wait: null,
  });
  const html = renderToStaticMarkup(createElement(TodayTable, { people: people([waiting]), work: true }));
  expect(githubMarks(html)).toBe(1);
  expect(jiraMarks(html)).toBe(1);
  const blocked = renderToStaticMarkup(
    createElement(TodayTable, { people: people([todayRow({ state: "blocked" })]), work: true }),
  );
  expect(githubMarks(blocked)).toBe(0);
  expect(jiraMarks(blocked)).toBe(1);
  const none = renderToStaticMarkup(createElement(TodayTable, { people: people([waiting]), work: false }));
  expect(jiraMarks(none)).toBe(0);
  expect(githubMarks(none)).toBe(0);
});

it("writes Ticket, and marks Dev and Review from GitHub only when a linked pull request gave them a number", () => {
  const done: IssueFlow & { doneDay: string } = {
    issue: issue("A-1", { status: "Done", statusCategory: "done", url: "u/A-1" }),
    memberId: 1,
    pull: null,
    devStartedAt: null,
    blockedSince: null,
    doneAt: at(6, 17),
    devDays: 1,
    reviewDays: 1,
    cycleDays: 2,
    ageDays: null,
    doneDay: day(6),
  };
  const jira = renderToStaticMarkup(createElement(FinishedTable, { flows: [done], unit: "tickets" }));
  expect(jira).toContain("Ticket");
  expect(jira).not.toContain(">Issue<");
  expect(githubMarks(jira)).toBe(0);
  const linked = { ...done, pull: { number: 1 } as unknown as PullRequest };
  const both = renderToStaticMarkup(createElement(FinishedTable, { flows: [linked], unit: "tickets" }));
  expect(githubMarks(both)).toBe(2);
  expect(both).toContain("Ticket");
  expect(both).not.toContain(">Issue<");
});

it("says Unassigned only for a ticket with no assignee, names a Jira user who is not on the team, and says Someone else for the rest", () => {
  const flow = (key: string, assigneeId: string | null): IssueFlow & { doneDay: string } => ({
    issue: issue(key, { status: "Done", statusCategory: "done", url: `u/${key}`, assigneeId }),
    memberId: null,
    pull: null,
    devStartedAt: null,
    blockedSince: null,
    doneAt: at(6, 17),
    devDays: 1,
    reviewDays: 1,
    cycleDays: 2,
    ageDays: null,
    doneDay: day(6),
  });
  const names = new Map([[1, "Ana Lee"]]);
  const jiraNames = new Map([["acc-gh", "Gil Har"]]);
  const html = renderToStaticMarkup(
    createElement(FinishedTable, {
      flows: [flow("A-1", null), flow("A-2", "acc-gh"), flow("A-3", "acc-gone")],
      names,
      jiraNames,
      unit: "tickets",
    }),
  );
  expect(count(html, "Unassigned")).toBe(1);
  expect(html).toContain("Gil Har");
  expect(html).toContain("Someone else");
  expect(html).not.toContain("/people/");
});

const point = (over: Partial<TrendPoint> = {}): TrendPoint => ({
  day: day(7),
  pace: null,
  task: null,
  review: null,
  linked: false,
  ...over,
});

it("says the review note comes from Jira statuses unless a linked pull request timed a ticket", () => {
  const jira = renderToStaticMarkup(createElement(Trends, { points: [point()], name: "Team", unit: "tickets" }));
  expect(githubMarks(jira)).toBe(0);
  expect(jira).toContain("Time in review status");
  expect(jira).toContain("Time per ticket");
  const both = renderToStaticMarkup(
    createElement(Trends, { points: [point({ linked: true })], name: "Team", unit: "tickets" }),
  );
  expect(githubMarks(both)).toBe(1);
  expect(both).toContain("Pull request to merge, or review status");
});

it("puts no space between a panel title and its source mark", () => {
  const both = renderToStaticMarkup(
    createElement(Trends, { points: [point({ linked: true })], name: "Team", unit: "tickets" }),
  );
  expect(both).not.toMatch(/\s(<span class="whitespace-nowrap">)?\u2060?<svg role="img" aria-label="From /);
});

const classesOf = (tag: string) => (tag.match(/class="([^"]*)"/)?.[1] ?? "").split(" ");

it("lines the three trend panels up on shared rows at desktop width, with the sample count", () => {
  const html = renderToStaticMarkup(
    createElement(Trends, {
      points: [point({ pace: 1, task: 2, review: 3 })],
      name: "Team",
      unit: "tickets",
      counts: { review: "Median of 7 in the last 4 weeks" },
    }),
  );
  const outer = classesOf(html.match(/<div[^>]*>/)?.[0] ?? "");
  expect(outer).toEqual(expect.arrayContaining(["md:grid-cols-3", "md:gap-y-0"]));
  const sections = html.match(/<section[^>]*>/g) ?? [];
  expect(sections).toHaveLength(3);
  for (const s of sections) {
    const panel = classesOf(s);
    expect(panel).toEqual(expect.arrayContaining(["md:row-span-3", "md:grid", "md:grid-rows-subgrid", "md:gap-y-0"]));
  }
  expect(html).toContain("Median of 7 in the last 4 weeks");
});

it("gives each trend panel a title block and two blocks, with or without data", () => {
  for (const points of [[point()], [point({ pace: 1, task: 2, review: 3 })]]) {
    const html = renderToStaticMarkup(createElement(Trends, { points, name: "Team", unit: "tickets" }));
    const parts = html.split("<section").slice(1);
    expect(parts).toHaveLength(3);
    for (const part of parts) {
      const body = part.split("</section>")[0] ?? "";
      // Count direct child <div>s by tracking depth; the panel's own header and its two blocks.
      let depth = 0;
      let children = 0;
      for (const tag of body.matchAll(/<div\b|<\/div>/g)) {
        if (tag[0] === "</div>") depth--;
        else {
          if (depth === 0) children++;
          depth++;
        }
      }
      expect(children).toBe(3);
    }
  }
});

it("carries a source on each conversation starter, and none on the vacation prompt", () => {
  const s = base({
    issues: [issue("A-1", { status: "Done", statusCategory: "done", assigneeId: "j1", resolvedAt: at(6, 17) })],
    transitions: [
      { issueKey: "A-1", at: at(5, 9), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(6, 17), from: "In Progress", to: "Done" },
    ] as Transition[],
    presence: [{ memberId: 1, day: "2025-09-01", status: "office" }],
  });
  const points = talkingPoints(s, 1, now);
  expect(points[0]).toEqual({ text: "Finished A-1, Thing. Worth a mention.", from: "jira" });
  expect(points.at(-1)).toEqual({
    text: "No vacation in the last 90 days, and none booked. Do they need a break?",
    from: null,
  });
});

it("marks the sprint's estimate advice from Jira", () => {
  const s = base({
    sprints: [{ id: 1, name: "S1", state: "active", startAt: null, endAt: null }],
    // A ticket with an estimate makes the team count in days; with no estimates at all there is no estimate advice to mark.
    issues: [issue("A-1", { sprintId: 1, estimate: null }), issue("B-1", { estimate: 3 })],
    settings: { ...base().settings, estimateField: { id: "customfield_9", name: "Estimate" } },
  });
  const plan = planSprint(s, { start: day(7), end: day(9), sprintId: 1 }, now);
  const advice = plan.advice.find((a) => a.title === "1 sprint ticket has no estimate");
  expect(advice?.from).toBe("jira");
});

it("words the slow-review starter the same with or without pull requests, and marks its source", () => {
  const decAt = (d: number, h = 9) => new Date(2025, 11, d, h).toISOString();
  // Ana's three tickets sat in review from December; Bo's and Cy's cleared within a day.
  const plan = [
    { key: "A-1", assignee: "j1", started: decAt(12), review: decAt(15) },
    { key: "A-2", assignee: "j1", started: decAt(12), review: decAt(15) },
    { key: "A-3", assignee: "j1", started: decAt(12), review: decAt(15) },
    { key: "B-1", assignee: "j2", started: at(5, 8), review: at(5, 10) },
    { key: "C-1", assignee: "j3", started: at(5, 8), review: at(5, 10) },
  ];
  const openPull = {
    id: "o/r#1",
    repo: "o/r",
    number: 1,
    title: "Open work",
    author: "x",
    createdAt: at(6),
    firstReviewAt: null,
    mergedAt: null,
    closedAt: null,
    additions: 1,
    deletions: 1,
    draft: false,
    issueKey: null,
    url: "",
  } as PullRequest;
  const snapshot = (pulls: PullRequest[]) =>
    base({
      issues: plan.map((p) =>
        issue(p.key, { status: "Done", statusCategory: "done", assigneeId: p.assignee, resolvedAt: at(6, 9) }),
      ),
      transitions: plan.flatMap((p) => [
        { issueKey: p.key, at: p.started, from: "To Do", to: "In Progress" },
        { issueKey: p.key, at: p.review, from: "In Progress", to: "In Review" },
        { issueKey: p.key, at: at(6, 9), from: "In Review", to: "Done" },
      ]) as Transition[],
      pulls,
      settings: { ...base().settings, reviewStatuses: ["In Review"] },
    });
  const starter = (pulls: PullRequest[]) =>
    talkingPoints(snapshot(pulls), 1, now).find((p) => p.text.includes("Are reviewers hard to find?"));

  const jira = starter([]);
  expect(jira?.text).toMatch(/^Their tickets wait in review \d+\.\d days, the team’s usual is \d+\.\d\./);
  expect(jira?.from).toBe("jira");

  // Pull requests are synced but none is linked to a ticket: Jira still times every ticket.
  const unlinked = starter([openPull]);
  expect(unlinked?.text).toMatch(/^Their tickets wait in review \d+\.\d days, the team’s usual is \d+\.\d\./);
  expect(unlinked?.from).toBe("jira");

  // The same snapshot on the Trends panels: no linked pull request, so Jira times review too.
  const unlinkedSnapshot = snapshot([openPull]);
  const trends = trend(unlinkedSnapshot, issueFlows(unlinkedSnapshot, now), now);
  const panels = renderToStaticMarkup(createElement(Trends, { points: trends, name: "Team", unit: "tickets" }));
  expect(githubMarks(panels)).toBe(0);
  expect(jiraMarks(panels)).toBe(3);
  expect(panels).toContain("Time in review status");

  // One of Ana's tickets has a merged pull request; the other two are timed by Jira.
  const merged = {
    ...openPull,
    id: "o/r#2",
    number: 2,
    createdAt: decAt(12),
    mergedAt: decAt(15),
    closedAt: decAt(15),
    issueKey: "A-1",
  } as PullRequest;
  const mixed = starter([merged]);
  expect(mixed?.text).toMatch(/^Their tickets wait in review \d+\.\d days, the team’s usual is \d+\.\d\./);
  expect(mixed?.from).toBe("both");
});
