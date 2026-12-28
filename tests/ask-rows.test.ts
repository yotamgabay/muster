import { describe, expect, it } from "vitest";
import { type Answer, type AnswerData, answer, type PullItem, type State, type TicketItem } from "@/lib/ask";
import type { Part, Response } from "@/lib/ask-panel";
import { rowCount, workRows } from "@/lib/ask-rows";
import { summary } from "@/lib/ask-summary";
import type { Issue, Member, Snapshot } from "@/lib/types";

/** Local time in January 2026. The 14th, the fixed "now", is a Wednesday. Monday the 12th is a holiday. */
const NOW = new Date(2026, 0, 14, 12);
const at = (day: number, hour = 12) => new Date(2026, 0, day, hour).toISOString();
const period = { start: "2026-01-07", end: "2026-01-14" };
const names = [
  { id: 1, name: "Ana Levi" },
  { id: 2, name: "Ben Katz" },
];

const ticketItem = (key: string, state: State, over: Partial<TicketItem> = {}): TicketItem => ({
  kind: "ticket",
  memberId: 1,
  day: "2026-01-12",
  key,
  title: `Title ${key}`,
  url: `https://jira.example/${key}`,
  status: state === "blocked" ? "Blocked" : "In Progress",
  state,
  worked: null,
  started: null,
  ...over,
});
const pullItem = (id: string, state: "finished" | "inProgress", over: Partial<PullItem> = {}): PullItem => ({
  kind: "pull",
  memberId: 1,
  day: "2026-01-12",
  id,
  title: `PR ${id}`,
  url: `https://github.example/a/b/pull/${id}`,
  state,
  issueKey: null,
  worked: null,
  started: null,
  ...over,
});
const answerOf = (what: Answer["query"]["what"], items: Answer["items"]): Answer => ({
  query: { who: "team", what, period, states: [], quietDays: null, view: "list" },
  items,
  groups: [],
  reviews: null,
  notes: [],
});
const jira = (items: TicketItem[]): Part => ({ source: "Jira", answer: answerOf("tickets", items) });
const github = (items: PullItem[]): Part => ({ source: "GitHub", answer: answerOf("pulls", items) });
const responseOf = (...parts: Part[]): Response => ({ period, parts });

describe("work rows", () => {
  it("gives a ticket and its open pull request one row, from both systems", () => {
    const r = responseOf(
      jira([ticketItem("ORB-12", "inProgress")]),
      github([pullItem("a/b#9", "inProgress", { issueKey: "orb-12" })]),
    );
    const rows = workRows(r, names);
    expect(rows.map((x) => [x.id, x.from])).toEqual([["ticket-ORB-12", "both"]]);
    expect(rows[0]?.pulls.map((p) => p.id)).toEqual(["a/b#9"]);
    expect(rowCount(r)).toBe(1);
  });

  it("marks a finished ticket with an open pull request as in progress, with the pull request's days and date", () => {
    const r = responseOf(
      jira([ticketItem("ORB-7", "finished", { day: "2026-01-05", days: 5 })]),
      github([pullItem("a/b#10", "inProgress", { issueKey: "ORB-7", day: "2026-01-13", days: 2 })]),
    );
    const [row] = workRows(r, names);
    expect(row).toMatchObject({ state: "inProgress", day: "2026-01-13", days: 2 });
  });

  it("gives a pull request with no ticket in the answer a row of its own, from GitHub", () => {
    const r = responseOf(github([pullItem("a/b#3", "finished", { issueKey: "ORB-99" })]));
    expect(workRows(r, names).map((x) => [x.id, x.from])).toEqual([["pull-a/b#3", "github"]]);
  });

  it("orders blocked, then in progress, then finished; then by name, and never by days", () => {
    const r = responseOf(
      jira([
        ticketItem("ORB-2", "finished", { memberId: 2, days: 1 }),
        ticketItem("ORB-10", "inProgress", { memberId: 2, days: 9 }),
        ticketItem("ORB-3", "inProgress", { memberId: 1, days: 1 }),
        ticketItem("ORB-4", "blocked", { memberId: 2, days: 0 }),
      ]),
    );
    expect(workRows(r, names).map((x) => x.id)).toEqual([
      "ticket-ORB-4",
      "ticket-ORB-3",
      "ticket-ORB-10",
      "ticket-ORB-2",
    ]);
  });
});

describe("sorted work rows", () => {
  const sorted = (sort: Response["sort"], parts: Part[], limit: number | null = null): Response => ({
    ...responseOf(...parts),
    sort,
    limit,
  });
  const ids = (r: Response) => workRows(r, names).map((x) => x.id);

  it("orders by worked days, most first, for the longest; nulls are left out", () => {
    const r = sorted("longest", [
      jira([
        ticketItem("ORB-1", "finished", { worked: 4, started: "2026-01-02" }),
        ticketItem("ORB-2", "inProgress", { worked: 9, started: "2026-01-05" }),
        ticketItem("ORB-3", "blocked", { worked: null, started: null }),
        ticketItem("ORB-4", "inProgress", { worked: 9, started: "2026-01-06" }),
      ]),
    ]);
    expect(ids(r)).toEqual(["ticket-ORB-2", "ticket-ORB-4", "ticket-ORB-1"]);
  });

  it("orders by start day, earliest first, for the oldest", () => {
    const r = sorted("oldest", [
      jira([
        ticketItem("ORB-1", "inProgress", { worked: 1, started: "2026-01-09" }),
        ticketItem("ORB-2", "finished", { worked: 2, started: "2026-01-02" }),
        ticketItem("ORB-3", "inProgress", { worked: 3, started: null }),
      ]),
    ]);
    expect(ids(r)).toEqual(["ticket-ORB-2", "ticket-ORB-1"]);
  });

  it("orders by the row's day, latest first, for the most recent, with nulls last", () => {
    const r = sorted("recent", [
      jira([
        ticketItem("ORB-1", "inProgress", { day: "2026-01-09" }),
        ticketItem("ORB-2", "finished", { day: null }),
        ticketItem("ORB-3", "finished", { day: "2026-01-13" }),
      ]),
    ]);
    expect(ids(r)).toEqual(["ticket-ORB-3", "ticket-ORB-1", "ticket-ORB-2"]);
  });

  it("keeps the limit: the first rows of the sort only", () => {
    const r = sorted(
      "longest",
      [jira([ticketItem("ORB-1", "inProgress", { worked: 1 }), ticketItem("ORB-2", "inProgress", { worked: 5 })])],
      1,
    );
    expect(ids(r)).toEqual(["ticket-ORB-2"]);
  });

  it("gives a ticket and its pull requests one row with the most worked days and the earliest start", () => {
    const r = sorted("longest", [
      jira([ticketItem("ORB-7", "inProgress", { worked: 3, started: "2026-01-08" })]),
      github([pullItem("a/b#10", "inProgress", { issueKey: "ORB-7", worked: 6, started: "2026-01-06" })]),
    ]);
    const [row] = workRows(r, names);
    expect(row).toMatchObject({ id: "ticket-ORB-7", worked: 6, started: "2026-01-06" });
  });

  it("does not sort by state: blocked work can be the longest", () => {
    const r = sorted("longest", [
      jira([ticketItem("ORB-1", "finished", { worked: 2 }), ticketItem("ORB-2", "blocked", { worked: 8 })]),
    ]);
    expect(ids(r)).toEqual(["ticket-ORB-2", "ticket-ORB-1"]);
  });
});

describe("the one-sentence summary", () => {
  it("counts a ticket and its pull request once", () => {
    const r = responseOf(
      jira([ticketItem("ORB-7", "finished")]),
      github([pullItem("a/b#10", "inProgress", { issueKey: "ORB-7" })]),
    );
    expect(summary(r, "team", names)).toBe("Team: 1 in progress.");
  });

  it("counts a merged pull request that belongs to a finished ticket once", () => {
    const r = responseOf(
      jira([ticketItem("ORB-7", "finished")]),
      github([pullItem("a/b#11", "finished", { issueKey: "ORB-7" })]),
    );
    expect(summary(r, "team", names)).toBe("Team: 1 finished.");
  });
});

describe("days in the state", () => {
  it("counts a ticket blocked since 3 working days ago as 3 days, across a weekend and a holiday", () => {
    // Thu 8 Jan, 12:00 to Wed 14 Jan, 12:00: Fri 9, Tue 13 and half of Thu 8 and Wed 14 are working days; Mon 12 is a holiday.
    const issue: Issue = {
      key: "ORB-12",
      summary: "Login bug",
      type: "Task",
      status: "Blocked",
      statusCategory: "doing",
      assigneeId: "j1",
      points: null,
      createdAt: at(2),
      resolvedAt: null,
      sprintId: null,
      url: "https://jira.example/ORB-12",
      updatedAt: at(12),
    };
    const member = (id: number, name: string): Member => ({
      id,
      name,
      role: "Developer",
      groupName: "",
      focus: 100,
      jiraAccountId: `j${id}`,
      githubLogin: name.split(" ")[0] ?? name,
      active: true,
    });
    const snapshot: Snapshot = {
      members: [member(1, "Ana Levi"), member(2, "Ben Katz")],
      presence: [],
      holidays: [{ day: "2026-01-12", name: "Test holiday" }],
      issues: [issue],
      transitions: [{ issueKey: "ORB-12", at: at(8), from: "In Progress", to: "Blocked" }],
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
      },
    };
    const data: AnswerData = { snapshot, activity: [], meetings: [], voices: [], points: [] };
    const result = answer(
      {
        who: "team",
        what: "tickets",
        period: { start: "2026-01-01", end: "2026-01-14" },
        states: [],
        quietDays: null,
        view: "list",
      },
      data,
      NOW,
    );
    const ticket = result.items.find((i) => i.kind === "ticket");
    expect(ticket).toMatchObject({ kind: "ticket", key: "ORB-12", state: "blocked", days: 3 });
    expect(workRows(responseOf({ source: "Jira", answer: result }), names)[0]?.days).toBe(3);
  });
});
