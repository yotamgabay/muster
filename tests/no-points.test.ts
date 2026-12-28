import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sprintGap } from "@/app/planner/gap";
import { TimeSpent } from "@/app/planner/time-spent";
import { Burndown, FinishedTable, LoadBar, WeeklyTrend } from "@/components/charts";
import { Trends } from "@/components/trends";
import { burndown, sprintHealth, sprintWords } from "@/lib/brief";
import { readEstimate } from "@/lib/estimate";
import { amount, memberStats, sizeTable, sizing, statusDays } from "@/lib/metrics";
import { loadFacts, loadWords, planSprint } from "@/lib/planner";
import type { Issue, IssueFlow, MemberPlan, Snapshot, SprintPlan, Transition } from "@/lib/types";
import type { JiraConfig } from "../src/lib/sync/jira";
import { fetchJira } from "../src/lib/sync/jira";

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
      llmModel: "",
      taskHow: "",
      taskTitle: "{title}",
      taskBody: "",
      taskProject: "",
      taskType: "Task",
      taskLang: "meeting",
      wordsModel: "fast",
      googleClientId: "",
    },
    ...over,
  };
}

const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: key,
  type: "Story",
  status: "In Progress",
  statusCategory: "doing",
  assigneeId: "j1",
  points: null,
  createdAt: at(5, 9),
  resolvedAt: null,
  sprintId: null,
  url: `u/${key}`,
  ...over,
});

const move = (issueKey: string, when: string, from: string, to: string): Transition => ({
  issueKey,
  at: when,
  from,
  to,
});

describe("readEstimate", () => {
  it("reads numbers, durations and select options as days", () => {
    expect(readEstimate(3)).toEqual({ days: 3, unread: null });
    expect(readEstimate("3")).toEqual({ days: 3, unread: null });
    expect(readEstimate("2d")).toEqual({ days: 2, unread: null });
    expect(readEstimate("4h")).toEqual({ days: 0.5, unread: null });
    expect(readEstimate("1w 1d")).toEqual({ days: 6, unread: null });
    expect(readEstimate({ value: "2d" })).toEqual({ days: 2, unread: null });
  });

  it("keeps what it cannot read as text, and treats null as neither", () => {
    expect(readEstimate("Large")).toEqual({ days: null, unread: "Large" });
    expect(readEstimate("2-3d")).toEqual({ days: null, unread: "2-3d" });
    expect(readEstimate(-1)).toEqual({ days: null, unread: "-1" });
    expect(readEstimate(null)).toEqual({ days: null, unread: null });
    expect(readEstimate("")).toEqual({ days: null, unread: null });
  });

  it("reads a rich-text paragraph, and reports lists and other objects as unread", () => {
    const doc = (text: string) => ({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });
    expect(readEstimate(doc("2d"))).toEqual({ days: 2, unread: null });
    expect(readEstimate({ type: "doc", content: [] })).toEqual({ days: null, unread: null });
    expect(readEstimate([{ value: "2d" }])).toEqual({ days: null, unread: "2d" });
    expect(readEstimate([])).toEqual({ days: null, unread: null });
    expect(readEstimate({ name: "Big" })).toEqual({ days: null, unread: "Big" });
  });
});

describe("fetchJira with a team estimate field and no story points", () => {
  const cfg: JiraConfig = {
    site: "acme.atlassian.net",
    email: "lead@acme.com",
    token: "secret-token-123",
    projects: ["ORB"],
    boardId: null,
    historyDays: 90,
    estimateField: "customfield_9",
  };
  const raw = (id: string, estimate: unknown) => ({
    id,
    key: `ORB-${id}`,
    fields: {
      summary: "Thing",
      issuetype: { name: "Story" },
      status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
      assignee: { accountId: "j1", displayName: "Ana", accountType: "atlassian" },
      created: "2026-01-05T10:00:00.000Z",
      resolutiondate: null,
      updated: null,
      customfield_9: estimate,
    },
  });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const sent: { path: string; fields?: string[] }[] = [];
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const body = init.body ? JSON.parse(String(init.body)) : {};
    sent.push({ path: url.pathname, fields: body.fields });
    const p = url.pathname;
    if (p.endsWith("/myself")) return json({});
    if (p.endsWith("/field"))
      return json([
        { id: "summary", name: "Summary", custom: false },
        { id: "customfield_9", name: "Work estimate analysis", custom: true },
      ]);
    if (p.endsWith("/search/jql")) return json({ issues: [raw("1", "2d"), raw("2", "Large")], isLast: true });
    if (p.endsWith("/changelog/bulkfetch")) return json({ issueChangeLogs: [] });
    if (p.endsWith("/multiProjectSearch")) return json([]);
    return json({}, 500);
  }) as typeof globalThis.fetch;
  const net = { fetch, sleep: async () => {} };

  it("reads the picked field into each ticket, and lists the custom fields", async () => {
    const data = await fetchJira(cfg, net);
    expect(sent.find((c) => c.path.endsWith("/search/jql"))?.fields).toContain("customfield_9");
    expect(data.issues.find((i) => i.key === "ORB-1")?.estimate).toBe(2);
    expect(data.issues.find((i) => i.key === "ORB-2")?.estimateText).toBe("Large");
    expect(data.fields).toEqual([{ id: "customfield_9", name: "Work estimate analysis" }]);
    expect(data.estimateReadId).toBe("customfield_9");
    const picked = snap({
      issues: data.issues,
      settings: { ...snap().settings, estimateField: { id: "customfield_9", name: "Work estimate analysis" } },
    });
    expect(sizing(picked).unit).toBe("days");
  });

  it("leaves estimates empty when no field is picked", async () => {
    const data = await fetchJira({ ...cfg, estimateField: null }, net);
    expect(data.issues.every((i) => i.estimate === null && i.estimateText === null)).toBe(true);
    expect(data.estimateReadId).toBeNull();
    expect(sizing(snap({ issues: data.issues })).unit).toBe("tickets");
  });
});

describe("sizing", () => {
  const estimated = [issue("A-1", { estimate: 2 }), issue("A-2", { points: 5 })];

  it("counts estimated days when a field is picked, never points", () => {
    const s = snap({
      issues: estimated,
      settings: { ...snap().settings, estimateField: { id: "customfield_9", name: "Estimate" } },
    });
    expect(sizing(s).unit).toBe("days");
    expect(sizing(s).of(estimated[0] as Issue)).toBe(2);
  });

  it("counts tickets when a field is picked but no ticket has an estimate", () => {
    const s = snap({
      issues: [issue("B-1", { points: 5 })],
      settings: { ...snap().settings, estimateField: { id: "customfield_9", name: "Estimate" } },
    });
    expect(sizing(s).unit).toBe("tickets");
  });

  it("counts tickets when nothing is picked, even if story points exist", () => {
    expect(sizing(snap({ issues: [issue("C-1")] })).unit).toBe("tickets");
    expect(sizing(snap({ issues: [issue("C-1", { points: 3 })] })).unit).toBe("tickets");
  });

  it("writes each unit in words", () => {
    expect(amount(2.5, "days")).toBe("2.5 estimated days");
    expect(amount(1, "days")).toBe("1 estimated day");
    expect(amount(3, "tickets")).toBe("3 tickets");
    expect(amount(1, "tickets")).toBe("1 ticket");
  });
});

describe("where the time went", () => {
  const sprintId = 7;
  const done = issue("T-1", { sprintId, status: "Done", statusCategory: "done", resolvedAt: at(6, 12) });
  const started = issue("T-2", { sprintId, status: "In Progress", statusCategory: "doing", createdAt: at(12, 12) });
  const waiting = issue("T-3", { sprintId, status: "To Do", statusCategory: "todo" });
  const s = snap({
    issues: [done, started, waiting],
    transitions: [move("T-1", at(5, 12), "To Do", "Done")],
  });

  it("says Not started only for a ticket still to do", () => {
    const html = renderToStaticMarkup(createElement(TimeSpent, { s, sprintId, name: "S7", unit: "days" }));
    expect(html.match(/Not started/g)).toHaveLength(1);
    expect(html).toContain("Done");
    expect(html).toContain("In progress");
  });

  it("writes one day in the singular", () => {
    const one = snap({
      issues: [done],
      transitions: [
        move("T-1", at(5, 12), "To Do", "In Progress"),
        move("T-1", at(6, 12), "In Progress", "In Review"),
        move("T-1", at(7, 12), "In Review", "Done"),
      ],
    });
    const html = renderToStaticMarkup(createElement(TimeSpent, { s: one, sprintId, name: "S7", unit: "days" }));
    expect(html).toContain('aria-label="T-1: 1 day in progress, 1 day in review"');
    expect(html).toContain('title="1 day in progress"');
    expect(html).toContain('title="1 day in review"');
  });
});

describe("statusDays", () => {
  // Ana works Monday to Friday. A-1 goes In Progress (Mon 12:00) -> In Review (Tue 12:00) -> In Progress (Wed 12:00)
  // -> Blocked (Thu 12:00) -> Done (Fri 12:00). A-2 is in progress since Fri 12:00, across a weekend.
  const issues = [
    issue("A-1", {
      status: "Done",
      statusCategory: "done",
      createdAt: at(5, 9),
      resolvedAt: at(9, 12),
    }),
    issue("A-2", { createdAt: at(5, 9) }),
  ];
  const moves = [
    move("A-1", at(5, 12), "To Do", "In Progress"),
    move("A-1", at(6, 12), "In Progress", "In Review"),
    move("A-1", at(7, 12), "In Review", "In Progress"),
    move("A-1", at(8, 12), "In Progress", "Blocked"),
    move("A-1", at(9, 12), "Blocked", "Done"),
    move("A-2", at(9, 12), "To Do", "In Progress"),
  ];

  it("adds up every in-progress and review stretch, leaves out blocked time", () => {
    const got = statusDays(snap({ issues, transitions: moves }), issues, new Date(at(12, 12)));
    expect(got.get("A-1")?.progress).toBeCloseTo(2, 5);
    expect(got.get("A-1")?.review).toBeCloseTo(1, 5);
  });

  it("does not count weekends", () => {
    const got = statusDays(snap({ issues, transitions: moves }), issues, new Date(at(12, 12)));
    // Friday noon to Monday noon is one working day: the weekend is excluded.
    expect(got.get("A-2")?.progress).toBeCloseTo(1, 5);
  });

  it("does not count the assignee's day off", () => {
    const off = snap({
      issues,
      transitions: moves,
      presence: [{ memberId: 1, day: d(6), status: "vacation" }],
    });
    const got = statusDays(off, issues, new Date(at(12, 12)));
    expect(got.get("A-1")?.progress).toBeCloseTo(1.5, 5);
  });
});

describe("a sprint without points", () => {
  const now = new Date(at(19, 12));
  const finished = Array.from({ length: 6 }, (_, i) =>
    issue(`D-${i}`, { status: "Done", statusCategory: "done", resolvedAt: at(6 + i, 12), estimate: 2 }),
  );
  const open = [issue("O-1", { sprintId: 7, estimate: 3 }), issue("O-2", { sprintId: 7, estimate: 1.5 })];
  const sprint = {
    id: 7,
    name: "S7",
    state: "active" as const,
    startAt: at(19, 9),
    endAt: at(23, 18),
    completedAt: null,
    clean: null,
  };
  const moves = finished.flatMap((i, n) => [
    move(i.key, at(5, 10), "To Do", "In Progress"),
    move(i.key, at(6 + n, 12), "In Progress", "Done"),
  ]);
  const data = (field: boolean) =>
    snap({
      issues: [...finished, ...open].map((i) => (field ? { ...i, points: 8 } : { ...i, estimate: null })),
      transitions: moves,
      sprints: [sprint],
      settings: { ...snap().settings, estimateField: field ? { id: "customfield_9", name: "Estimate" } : null },
    });

  it.each([
    ["days", true, 4.5],
    ["tickets", false, 2],
  ] as const)("never says points when counting %s", (unit, field, total) => {
    const s = data(field);
    // Stray story points must not bring points back when a field is picked.
    expect(sizing(s).unit).toBe(unit);
    const plan = planSprint(s, { start: d(19), end: d(23), sprintId: 7 }, now);
    const person = plan.members[0] as MemberPlan;
    expect(person.basis).toBe("own");
    const burn = burndown(s, sprint, now);
    expect(burn?.total).toBe(total);
    const load = plan.assigned + plan.unassigned;
    const text = [
      ...plan.advice.map((a) => `${a.title} ${a.detail}`),
      loadFacts(person, true, unit),
      loadWords("S7", load, plan, unit).verdict,
      loadWords("S7", load, plan, unit).title,
      sprintWords("S7", plan, 3, unit).left,
      renderToStaticMarkup(createElement(LoadBar, { load, likely: 4, high: 5, over: false, unit })),
      renderToStaticMarkup(
        createElement(Burndown, { total, ideal: [total, 0], actual: [total], carry: 1, unit }),
      ).replace(/ points="[^"]*"/g, ""),
      renderToStaticMarkup(
        createElement(WeeklyTrend, { points: [{ weekStart: d(5), issues: 2, points: 4, medianCycle: 1 }], unit }),
      ),
    ].join("\n");
    expect(text).not.toMatch(/\bpoints?\b/i);
  });

  it("counts a points-only team in tickets, with no point figure on any page", () => {
    const pointsOnly = snap({
      issues: [...finished, ...open].map((i) => ({ ...i, estimate: null, points: 8 })),
      transitions: moves,
      sprints: [sprint],
    });
    expect(sizing(pointsOnly).unit).toBe("tickets");
    const plan = planSprint(pointsOnly, { start: d(19), end: d(23), sprintId: 7 }, now);
    const person = plan.members[0] as MemberPlan;
    const load = plan.assigned + plan.unassigned;
    expect(load).toBe(open.length);
    expect(burndown(pointsOnly, sprint, now)?.total).toBe(open.length);
    const stats = memberStats(pointsOnly, d(6), d(11), now)[0];
    expect(stats?.donePoints).toBe(stats?.doneIssues);
    expect(sizeTable(pointsOnly, d(6), d(11))).toEqual([]);
    // Strip SVG point lists first: they are coordinates, not a figure.
    const bare = (html: string) => html.replace(/ points="[^"]*"/g, "");
    const flow: IssueFlow & { doneDay: string } = {
      issue: finished[0] as Issue,
      memberId: 1,
      pull: null,
      devStartedAt: null,
      blockedSince: null,
      doneAt: at(6, 12),
      devDays: 1,
      reviewDays: 1,
      cycleDays: 2,
      ageDays: null,
      doneDay: d(6),
    };
    const text = [
      ...plan.advice.map((a) => `${a.title} ${a.detail}`),
      loadFacts(person, true, "tickets"),
      loadWords("S7", load, plan, "tickets").verdict,
      loadWords("S7", load, plan, "tickets").title,
      sprintWords("S7", plan, 3, "tickets").left,
      bare(renderToStaticMarkup(createElement(LoadBar, { load, likely: 4, high: 5, over: false, unit: "tickets" }))),
      bare(
        renderToStaticMarkup(
          createElement(Burndown, { total: 2, ideal: [2, 0], actual: [2], carry: 1, unit: "tickets" }),
        ),
      ),
      bare(
        renderToStaticMarkup(
          createElement(WeeklyTrend, {
            points: [{ weekStart: d(5), issues: 2, points: 4, medianCycle: 1 }],
            unit: "tickets",
          }),
        ),
      ),
      bare(
        renderToStaticMarkup(
          createElement(Trends, {
            points: [{ day: d(19), pace: 1, task: 2, review: 3, linked: false }],
            name: "Team",
            unit: "tickets",
          }),
        ),
      ),
      bare(renderToStaticMarkup(createElement(FinishedTable, { flows: [flow], unit: "tickets" }))),
    ].join("\n");
    expect(text).not.toMatch(/\bpoints?\b/i);
  });
});

describe("sprintGap", () => {
  const good = { source: "jira" as const, ok: true, message: "", finishedAt: at(5), id: 1 };
  const jira = { demo: false, connected: true, lastSync: good, lastGood: good };
  const sprint = {
    id: 7,
    name: "S7",
    state: "active" as const,
    startAt: at(5),
    endAt: at(16),
    completedAt: null,
    clean: null,
  };
  const title = (s: Snapshot, over: Partial<typeof jira> = {}) => sprintGap(s, { ...jira, ...over })?.title ?? null;

  it("names the first thing that is missing", () => {
    const s = snap();
    expect(title(s, { connected: false })).toBe("Jira is not connected");
    const never = null as never;
    const failed = { ...good, ok: false, message: "No" };
    expect(title(s, { lastGood: never })).toBe("Jira is not synced yet");
    expect(title(s, { lastGood: never, lastSync: failed })).toBe("Jira sync failed: No");
    expect(title(s)).toBe("No board set");
    expect(title(snap({ settings: { ...s.settings, jiraBoardId: 3 } }))).toBe("The board has no sprints");
    expect(title(snap({ sprints: [{ ...sprint, state: "future" }] }))).toBe("No sprint is running");
    expect(title(snap({ sprints: [sprint] }))).toBe("This sprint has no tickets");
    expect(title(snap({ sprints: [sprint], issues: [issue("A-1", { sprintId: 7 })] }))).toBeNull();
  });
});

describe("wording without points", () => {
  const plan = (over: Partial<MemberPlan> = {}): MemberPlan => ({
    memberId: 1,
    workingDays: 5,
    availableDays: 5,
    low: 2,
    likely: 4,
    high: 6,
    assigned: 3,
    basis: "own",
    ...over,
  });

  it("says estimated days and tickets, and tickets when no unit is given", () => {
    expect(loadFacts(plan(), true, "days")).toBe("3 estimated days assigned, usually 4");
    expect(loadFacts(plan(), true, "tickets")).toBe("3 tickets assigned, usually 4");
    expect(loadFacts(plan(), true)).toBe("3 tickets assigned, usually 4");
  });

  it("words the load in the unit it is counted in", () => {
    const words = loadWords("Sprint", 20, { low: 10, likely: 12, high: 15 }, "days");
    expect(words.verdict).toBe("Sprint has about 8 estimated days too many");
    expect(`${words.verdict} ${words.title}`).not.toMatch(/\bpoints?\b/i);
    expect(loadWords("Sprint", 20, { low: 10, likely: 12, high: 15 }, "tickets").title).not.toMatch(/\bpoints?\b/i);
  });

  it("says the sprint's work left in its unit", () => {
    const sprint: SprintPlan = {
      start: d(5),
      end: d(9),
      members: [],
      low: 0,
      likely: 0,
      high: 0,
      assigned: 3,
      unassigned: 0,
      others: 0,
      advice: [],
    };
    expect(sprintWords("S1", sprint, 0, "days").left).toBe("3 estimated days left and no working days to go.");
    expect(sprintWords("S1", sprint, 0).left).toBe("3 tickets left and no working days to go.");
  });
});

describe("Today's sprint card with stray story points", () => {
  const now = new Date(at(19, 12));
  const sprint = {
    id: 7,
    name: "S7",
    state: "active" as const,
    startAt: at(19, 9),
    endAt: at(23, 18),
    completedAt: null,
    clean: null,
  };
  const finished = Array.from({ length: 6 }, (_, i) =>
    issue(`D-${i}`, { status: "Done", statusCategory: "done", resolvedAt: at(6 + i, 12), points: 8 }),
  );
  const done = issue("T-1", { sprintId: 7, status: "Done", statusCategory: "done", resolvedAt: at(19, 10), points: 8 });
  const open = [issue("T-2", { sprintId: 7, points: 8 }), issue("T-3", { sprintId: 7, points: 8 })];
  const moves = [
    ...finished.flatMap((i, n) => [
      move(i.key, at(5, 10), "To Do", "In Progress"),
      move(i.key, at(6 + n, 12), "In Progress", "Done"),
    ]),
    move("T-1", at(18, 10), "To Do", "In Progress"),
    move("T-1", at(19, 10), "In Progress", "Done"),
  ];
  const s = snap({ issues: [...finished, done, ...open], transitions: moves, sprints: [sprint] });

  it("counts tickets, not points, when no estimate field is picked", () => {
    expect(sizing(s).unit).toBe("tickets");
  });

  it("burns down tickets: the total is the ticket count and drops by 1 per finished ticket", () => {
    const burn = burndown(s, sprint, now);
    expect(burn?.total).toBe(3);
    expect(burn?.actual[0]).toBe(3);
    expect(burn?.actual[1]).toBe(2);
  });

  it("plans the open tickets as the load", () => {
    const plan = planSprint(s, { start: d(19), end: d(23), sprintId: 7 }, now);
    expect(plan.assigned + plan.unassigned).toBe(2);
  });

  it("words and draws the card with no points", () => {
    const unit = sizing(s).unit;
    const plan = planSprint(s, { start: d(19), end: d(23), sprintId: 7 }, now);
    const load = plan.assigned + plan.unassigned;
    const burn = burndown(s, sprint, now);
    const text = [
      sprintWords("S7", plan, 3, unit).left,
      renderToStaticMarkup(createElement(LoadBar, { load, likely: plan.likely, high: plan.high, over: false, unit })),
      renderToStaticMarkup(
        createElement(Burndown, {
          total: burn?.total ?? 0,
          ideal: burn?.ideal ?? [],
          actual: burn?.actual ?? [],
          carry: null,
          unit,
        }),
      ).replace(/ points="[^"]*"/g, ""),
    ].join("\n");
    expect(sprintWords("S7", plan, 3, unit).left).toContain("2 tickets left");
    expect(text).not.toMatch(/\bpoints?\b/i);
  });

  it("keeps estimated days when a field is picked and estimates exist", () => {
    const est = snap({
      issues: [issue("E-1", { estimate: 2, points: 8 })],
      settings: { ...snap().settings, estimateField: { id: "customfield_9", name: "Estimate" } },
    });
    expect(sizing(est).unit).toBe("days");
  });
});

describe("team total of small shares", () => {
  const now = new Date(at(19, 12));
  // Six people each finish 3 tickets in the 10 working days of a 14-day history: 0.3 a day each.
  const people = Array.from({ length: 6 }, (_, i) => ({
    id: i + 1,
    name: `P${i + 1}`,
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: `j${i + 1}`,
    githubLogin: `p${i + 1}`,
    active: true,
  }));
  const finished: Issue[] = [];
  const moves: Transition[] = [];
  for (const p of people)
    for (const day of [6, 7, 8]) {
      const key = `F-${p.id}-${day}`;
      finished.push(
        issue(key, {
          assigneeId: p.jiraAccountId,
          status: "Done",
          statusCategory: "done",
          resolvedAt: at(day, 12),
        }),
      );
      moves.push(move(key, at(5, 10), "To Do", "In Progress"), move(key, at(day, 12), "In Progress", "Done"));
    }
  const open = [issue("O-1", { sprintId: 7 }), issue("O-2", { sprintId: 7 })];
  const s = snap({
    members: people,
    issues: [...finished, ...open],
    transitions: moves,
    settings: { ...snap().settings, historyDays: 14 },
  });

  it("rounds the team total once, so six 0.3 shares of a day are not zero", () => {
    const plan = planSprint(s, { start: d(19), end: d(19), sprintId: 7 }, now);
    expect(plan.members.every((m) => m.basis === "own")).toBe(true);
    expect(plan.likely).toBe(2);
    expect(sprintHealth(plan)).not.toBe("over");
  });
});
