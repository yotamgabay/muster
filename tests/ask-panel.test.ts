import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/ask/route";
import { AskAnswer, noteSentence, notesOf } from "@/components/ask-answer";
import { periodLabel } from "@/components/ask-panel";
import { type Answer, type AnswerData, type Item as AskItem, parseQuery, VIEWS, type View, WHATS } from "@/lib/ask";
import {
  type Chips,
  DEFAULT_CHIPS,
  FILTERS,
  filtersFor,
  fix,
  PERIODS,
  parseChips,
  periodFor,
  type Response,
  respond,
  viewChoices,
  viewsFor,
} from "@/lib/ask-panel";
import { formatDay } from "@/lib/dates";
import { paletteItems } from "@/lib/palette";
import type { Ticket } from "@/lib/tickets";
import type { Member, PullRequest, ReviewTotals, Snapshot } from "@/lib/types";
import { notUnderstood, understand } from "@/lib/understand";

/** Local time in January 2026. The 14th, the fixed "now", is a Wednesday. Monday the 12th is a holiday. */
const NOW = new Date(2026, 0, 14, 12);
const at = (day: number, hour = 12) => new Date(2026, 0, day, hour).toISOString();

const member = (id: number, name: string, over: Partial<Member> = {}): Member => ({
  id,
  name,
  role: "Developer",
  groupName: "",
  focus: 100,
  jiraAccountId: `j${id}`,
  githubLogin: name.split(" ")[0] ?? name,
  active: true,
  ...over,
});
const ana = member(1, "Ana Levi");
const ben = member(2, "Ben Katz");
const dana = member(3, "Dana Cohen");
const members = [ana, ben, dana];

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    members,
    presence: [],
    holidays: [{ day: "2026-01-12", name: "Test holiday" }],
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
    },
    ...over,
  };
}

const pr = (n: number, author: string, mergedAt: string): PullRequest => ({
  id: `a/b#${n}`,
  repo: "a/b",
  number: n,
  title: `PR ${n}`,
  author,
  createdAt: at(2),
  firstReviewAt: null,
  mergedAt,
  closedAt: mergedAt,
  additions: 1,
  deletions: 1,
  draft: false,
  issueKey: null,
  url: `https://github.example/a/b/pull/${n}`,
});

const data = (over: Partial<Snapshot> = {}): AnswerData => ({
  snapshot: snap(over),
  activity: [],
  meetings: [],
  voices: [],
  points: [],
});

const tickets: Ticket[] = [
  {
    key: "ORB-12",
    title: "Login bug",
    owner: "Ana Levi",
    status: "In Progress",
    url: "https://jira.example/ORB-12",
    done: false,
  },
  {
    key: "ORB-40",
    title: "Old thing",
    owner: "Ben Katz",
    status: "Done",
    url: "https://jira.example/ORB-40",
    done: true,
  },
];
const meetings = [{ id: 7, title: "Sprint review", day: "2026-01-13" }];
const palette = (recording = 0) =>
  paletteItems(
    members.map((m) => ({ id: m.id, name: m.name, role: m.role, active: m.active })),
    meetings,
    recording,
    tickets,
  );
const understood = (text: string) =>
  understand(text, { members: members.map((m) => ({ id: m.id, name: m.name })), items: palette() });

describe("understand", () => {
  it("gives the right kind for each easy sentence", () => {
    expect(understood("open sprint")).not.toMatchObject({ kind: "go", item: { href: "/planner" } });
    expect(understood("open Levi")).toMatchObject({ kind: "go", item: { href: "/people/1" } });
    expect(understood("find ORB-12")).toMatchObject({ kind: "go", item: { ticket: "ORB-12" } });
    expect(understood("ORB-12")).toMatchObject({ kind: "go", item: { ticket: "ORB-12" } });
    expect(understood("start a recording")).toEqual({ kind: "record" });
    expect(understood("New recording?")).toEqual({ kind: "record" });
    expect(understood("what is blocked")).toEqual({
      kind: "ask",
      chips: { what: "tickets", filter: "blocked", period: "today", view: "list", who: "team" },
    });
    expect(understood("asdf qwerty")).toEqual({ kind: "unknown" });
  });

  it("finds a Hebrew name, with no ASCII word boundary", () => {
    const heb = [...members, member(4, "דנה כהן")];
    const u = understand("מה דנה כהן עשתה היום", {
      members: heb.map((m) => ({ id: m.id, name: m.name })),
      items: paletteItems(
        heb.map((m) => ({ id: m.id, name: m.name, role: "", active: true })),
        [],
        0,
        [],
      ),
    });
    expect(u).toEqual({
      kind: "ask",
      chips: { who: [4], what: "work", filter: "all", period: "today", view: "list", sort: null, limit: null },
    });
  });

  it("never goes or records for verbs that change data", () => {
    for (const text of ["delete Ana", "mark ORB-12 done", "set sprint", "sync Jira"]) {
      const u = understood(text);
      expect(u.kind, text).not.toBe("go");
      expect(u.kind, text).not.toBe("record");
    }
  });

  it("asks two named people side by side over the last 5 working days", () => {
    expect(understood("what Ana and Ben did in the last 5 working days")).toEqual({
      kind: "ask",
      chips: { who: [1, 2], what: "work", filter: "all", period: "d5", view: "sideBySide", sort: null, limit: null },
    });
  });

  it("chooses between two people with the same first name, and a full name is one person", () => {
    const two = [...members, member(4, "Dana Levi")];
    const items = paletteItems(
      two.map((m) => ({ id: m.id, name: m.name, role: m.role, active: m.active })),
      meetings,
      0,
      tickets,
    );
    const u = (text: string) => understand(text, { members: two.map((m) => ({ id: m.id, name: m.name })), items });
    const choiceIds = (text: string) => {
      const r = u(text);
      if (r.kind !== "choose") throw new Error(`${text}: ${r.kind}`);
      return r.items.map((i) => i.id).sort();
    };
    expect(choiceIds("what is blocked for Dana")).toEqual(["person:3", "person:4"]);
    expect(choiceIds("what Dana and Ben did")).toEqual(["person:3", "person:4"]);
    expect(u("what is blocked for Dana Cohen")).toEqual({
      kind: "ask",
      chips: { what: "tickets", filter: "blocked", period: "today", view: "list", who: [3] },
    });
    expect(u("what Dana Cohen and Ben did")).toEqual({
      kind: "ask",
      chips: { who: [2, 3], what: "work", filter: "all", view: "sideBySide", sort: null, limit: null },
    });
  });

  it("names two namesakes with the same role apart in the choices, and a full name still asks", () => {
    const two = [...members, member(4, "Dana Cohen")];
    const items = paletteItems(
      two.map((m) => ({ id: m.id, name: m.name, role: m.role, active: m.active })),
      meetings,
      0,
      tickets,
    );
    const u = (text: string) => understand(text, { members: two.map((m) => ({ id: m.id, name: m.name })), items });
    const labels = (text: string) => {
      const r = u(text);
      if (r.kind !== "choose") throw new Error(`${text}: ${r.kind}`);
      return r.items.map((i) => i.label);
    };
    expect(labels("what is blocked for Dana")).toEqual(["Dana Cohen (1)", "Dana Cohen (2)"]);
    expect(labels("Dana Cohen")).toEqual(["Dana Cohen (1)", "Dana Cohen (2)"]);
  });

  it("still answers a question in the past tense", () => {
    expect(understood("what was Ana working on")).toEqual({
      kind: "ask",
      chips: { who: [1], what: "work", filter: "all", view: "list", sort: null, limit: null },
    });
  });

  it("still answers a blocked question that says tickets", () => {
    const chips = { what: "tickets", filter: "blocked", period: "today", view: "list" };
    for (const text of ["blocked tickets", "which tickets are blocked"]) {
      expect(understood(text), text).toEqual({ kind: "ask", chips: { ...chips, who: "team" } });
    }
    expect(understood("Ana blocked tickets")).toEqual({ kind: "ask", chips: { ...chips, who: [1] } });
  });

  it("passes on a sentence about a named person that says something else", () => {
    for (const text of ["Ana reviews last 30 days", "Ana meetings", "show Ana tasks", "Ben blocked pull requests"]) {
      expect(understood(text), text).toEqual({ kind: "unknown" });
    }
  });

  it("does not show finished work for a question about what is open", () => {
    expect(understood("what does Ana have open")).toEqual({ kind: "unknown" });
    expect(understood("open Levi")).toMatchObject({ kind: "go", item: { href: "/people/1" } });
    expect(understood("what open tickets are blocked")).toEqual({
      kind: "ask",
      chips: { what: "tickets", filter: "blocked", period: "today", view: "list", who: "team" },
    });
  });
});

describe("sentences the lead asks, with a fixed day", () => {
  const TODAY = "2026-12-27";
  const asks = (text: string) =>
    understand(text, { members: members.map((m) => ({ id: m.id, name: m.name })), items: palette(), today: TODAY });
  const heb = [...members, member(4, "דנה כהן")];
  const hebAsks = (text: string) =>
    understand(text, {
      members: heb.map((m) => ({ id: m.id, name: m.name })),
      items: paletteItems(
        heb.map((m) => ({ id: m.id, name: m.name, role: "", active: true })),
        [],
        0,
        [],
      ),
      today: TODAY,
    });
  const sept = { from: "2026-09-01", to: null };

  it("asks for Ana's longest task from September until now, as one row", () => {
    expect(asks("what is Ana's longest task from September until now")).toEqual({
      kind: "ask",
      chips: { who: [1], what: "work", filter: "all", view: "list", sort: "longest", limit: 1, period: sept },
    });
  });

  it("asks the same for someone, which is the team", () => {
    expect(asks("what is someone's longest task from September until now")).toEqual({
      kind: "ask",
      chips: { who: "team", what: "work", filter: "all", view: "list", sort: "longest", limit: 1, period: sept },
    });
  });

  it("gives exactly the period each phrase says", () => {
    expect(asks("in the last 90 days")).toEqual({ kind: "ask", chips: { period: "d90" } });
    expect(asks("since September")).toEqual({ kind: "ask", chips: { period: sept } });
    expect(asks("in October")).toEqual({
      kind: "ask",
      chips: { period: { from: "2026-10-01", to: "2026-10-31" } },
    });
    expect(asks("last 6 weeks")).toEqual({ kind: "ask", chips: { period: { from: "2026-11-16", to: null } } });
    expect(asks("from 1 Sep")).toEqual({ kind: "ask", chips: { period: sept } });
  });

  it("reads the same periods in Hebrew", () => {
    expect(hebAsks("מאז ספטמבר")).toEqual({ kind: "ask", chips: { period: sept } });
    expect(hebAsks("באוקטובר")).toEqual({
      kind: "ask",
      chips: { period: { from: "2026-10-01", to: "2026-10-31" } },
    });
    expect(hebAsks("ב-6 השבועות האחרונים")).toEqual({
      kind: "ask",
      chips: { period: { from: "2026-11-16", to: null } },
    });
    expect(hebAsks("מ-1 בספטמבר")).toEqual({ kind: "ask", chips: { period: sept } });
    expect(hebAsks("ב-90 הימים האחרונים")).toEqual({ kind: "ask", chips: { period: "d90" } });
  });

  it("asks for the longest one as one row, to be merged into the chips on screen", () => {
    expect(asks("the longest one")).toEqual({ kind: "ask", chips: { sort: "longest", limit: 1 } });
  });

  it("asks for a named person's longest task in Hebrew since September", () => {
    expect(hebAsks("מה המשימה הארוכה ביותר של דנה כהן מאז ספטמבר")).toEqual({
      kind: "ask",
      chips: { who: [4], what: "work", filter: "all", view: "list", sort: "longest", limit: 1, period: sept },
    });
  });

  it("sorts by oldest, slowest and most recent as defined", () => {
    expect(asks("the oldest task")).toEqual({ kind: "ask", chips: { sort: "oldest", limit: 1, what: "work" } });
    expect(asks("the slowest task")).toEqual({ kind: "ask", chips: { sort: "longest", limit: 1, what: "work" } });
    expect(asks("the most recent task")).toEqual({ kind: "ask", chips: { sort: "recent", limit: 1, what: "work" } });
    expect(asks("the longest tasks")).toEqual({ kind: "ask", chips: { sort: "longest", limit: null, what: "work" } });
  });

  it("takes the subject of a sort from its word: tickets, pull requests, or work, with or without a name", () => {
    expect(asks("the longest ticket")).toEqual({ kind: "ask", chips: { sort: "longest", limit: 1, what: "tickets" } });
    expect(asks("the longest pull request")).toEqual({
      kind: "ask",
      chips: { sort: "longest", limit: 1, what: "pulls" },
    });
    expect(asks("Ana's longest pull request")).toEqual({
      kind: "ask",
      chips: { who: [1], what: "pulls", filter: "all", view: "list", sort: "longest", limit: 1 },
    });
    expect(asks("Ana's longest task")).toEqual({
      kind: "ask",
      chips: { who: [1], what: "work", filter: "all", view: "list", sort: "longest", limit: 1 },
    });
    expect(asks("the longest one")).toEqual({ kind: "ask", chips: { sort: "longest", limit: 1 } });
  });

  it("merges a sort with no limit over chips that show one row, so the one row goes", () => {
    const shown: Chips = { ...DEFAULT_CHIPS, sort: "longest", limit: 1 };
    const u = asks("the longest tasks");
    const merged = u.kind === "ask" ? { ...shown, ...u.chips } : shown;
    expect(merged).toMatchObject({ sort: "longest", limit: null });
  });

  it("refuses to rank people and says the part it did not understand", () => {
    const people = members.map((m) => ({ id: m.id, name: m.name }));
    expect(asks("who is the slowest")).toEqual({ kind: "unknown" });
    expect(notUnderstood("who is the slowest", people, [], TODAY)).toEqual({
      part: "who",
      suggestion: "the longest task",
    });
  });

  it("suggests a question in words people use, with the person, sort and period the sentence gave", () => {
    const people = members.map((m) => ({ id: m.id, name: m.name }));
    expect(notUnderstood("Ana reviews quarterly", people, [], TODAY).suggestion).toBe("what did Ana Levi do");
    expect(notUnderstood("Ana reviews since 1 Sep", people, [], TODAY).suggestion).toBe(
      "what did Ana Levi do since 1 Sep",
    );
    expect(notUnderstood("Ana's longest task since 1 Sep ever", people, [], TODAY).suggestion).toBe(
      "what is Ana Levi's longest task since 1 Sep",
    );
    expect(notUnderstood("the longest task ever", people, [], TODAY).suggestion).toBe("what is the longest task");
  });

  it("reads a one-day period as one date, on the chip and in the suggestion", () => {
    const people = members.map((m) => ({ id: m.id, name: m.name }));
    expect(periodLabel({ from: "2026-12-26", to: "2026-12-26" })).toBe("26 Dec");
    expect(periodLabel({ from: "2026-12-01", to: "2026-12-27" })).toBe("1–27 Dec");
    const out = notUnderstood("Ana reviews yesterday", people, [], TODAY);
    expect(out.suggestion).toBe("what did Ana Levi do on 26 Dec");
    expect(asks(out.suggestion)).toMatchObject({
      kind: "ask",
      chips: { period: { from: "2026-12-26", to: "2026-12-26" } },
    });
  });

  it("reads the Hebrew range of a sentence with a name, in its usual wording", () => {
    expect(hebAsks("מה המשימה הארוכה ביותר של דנה כהן מספטמבר ועד היום")).toEqual({
      kind: "ask",
      chips: { who: [4], what: "work", filter: "all", view: "list", sort: "longest", limit: 1, period: sept },
    });
  });

  it("names the words it does not understand, and suggests a question it does", () => {
    const people = members.map((m) => ({ id: m.id, name: m.name }));
    expect(asks("Ana reviews quarterly")).toEqual({ kind: "unknown" });
    const out = notUnderstood("Ana reviews quarterly", people, [], TODAY);
    expect(out.part).toBe("reviews quarterly");
    expect(asks(out.suggestion).kind).toBe("ask");
  });

  it("gives a suggestion built from the period when the sentence has one", () => {
    const people = members.map((m) => ({ id: m.id, name: m.name }));
    const out = notUnderstood("the longest task since 1 Sep ever", people, [], TODAY);
    expect(asks(out.suggestion)).toMatchObject({ kind: "ask", chips: { sort: "longest", limit: 1, period: sept } });
  });
});

describe("sorted answers", () => {
  it("is a list only, with the sort and limit kept, and drops a sort for a subject that cannot be sorted", () => {
    expect(viewChoices({ ...DEFAULT_CHIPS, who: [1, 2], sort: "longest", limit: 1 })).toEqual(["list"]);
    expect(fix({ ...DEFAULT_CHIPS, what: "presence", sort: "longest", limit: 1 })).toMatchObject({
      sort: undefined,
      limit: undefined,
    });
    expect(fix({ ...DEFAULT_CHIPS, what: "tickets", view: "chart", sort: "oldest" })).toMatchObject({
      view: "list",
      sort: "oldest",
    });
  });

  it("checks the sort, limit and range of the chips", () => {
    const base = { who: "team", what: "work", period: "d5", filter: "all", view: "list" };
    expect(parseChips({ ...base, sort: "longest", limit: 1 })).toEqual({
      chips: { ...base, sort: "longest", limit: 1 },
    });
    expect(parseChips({ ...base, period: { from: "2026-09-01", to: null } })).toEqual({
      chips: { ...base, period: { from: "2026-09-01", to: null } },
    });
    for (const bad of [
      { sort: "fastest" },
      { limit: 0 },
      { limit: 101 },
      { period: { from: "2026-02-30", to: null } },
      { period: { from: "2026-03-02", to: "2026-03-01" } },
    ]) {
      expect(parseChips({ ...base, ...bad }), JSON.stringify(bad)).toHaveProperty("error");
    }
  });

  it("says since when the period reaches further back than the history kept, and the sort in the answer", () => {
    const back = respond({ ...DEFAULT_CHIPS, what: "work", period: { from: "2025-01-01", to: null } }, data(), NOW);
    if ("error" in back) throw new Error(back.error);
    expect(back.since).toBe("2025-10-17");
    const recent = respond({ ...DEFAULT_CHIPS, what: "work", period: "d5" }, data(), NOW);
    if ("error" in recent) throw new Error(recent.error);
    expect(recent.since).toBeNull();
    const sorted = respond({ ...DEFAULT_CHIPS, what: "work", sort: "longest", limit: 1 }, data(), NOW);
    if ("error" in sorted) throw new Error(sorted.error);
    expect(sorted).toMatchObject({ sort: "longest", limit: 1 });
  });
});

describe("answer sentences and views", () => {
  const period = { start: "2026-01-07", end: "2026-01-14" };
  const answerOf = (what: Answer["query"]["what"], view: View, items: AskItem[]): Answer => ({
    query: { who: "team", what, period, states: [], quietDays: 3, view },
    items,
    groups: [],
    reviews: null,
    notes: [],
  });
  const responseOf = (source: "Jira" | "GitHub" | "Troop", answer: Answer): Response => ({
    period,
    parts: [{ source, answer }],
  });
  const html = (response: Response, view: View) =>
    renderToStaticMarkup(
      createElement(AskAnswer, { response, members: members.map((m) => ({ id: m.id, name: m.name })), view }),
    );

  it("says GitHub is not connected for the notConnected note", () => {
    expect(noteSentence({ code: "notConnected" }, "GitHub", new Map())).toBe("GitHub is not connected.");
  });

  it("says pull request for GitHub and ticket for Jira", () => {
    expect(noteSentence({ code: "unknownUpdate", count: 1 }, "GitHub", new Map())).toBe(
      "1 pull request has no known last update, so it is left out of the quiet filter.",
    );
    expect(noteSentence({ code: "unknownUpdate", count: 2 }, "GitHub", new Map())).toBe(
      "2 pull requests have no known last update, so they are left out of the quiet filter.",
    );
    expect(noteSentence({ code: "unknownUpdate", count: 2 }, "Jira", new Map())).toBe(
      "2 tickets have no known last update, so they are left out of the quiet filter.",
    );
  });

  it("shows whole working days for a fractional quiet count", () => {
    const ticket: AskItem = {
      kind: "ticket",
      memberId: 1,
      day: null,
      key: "ORB-12",
      title: "Login bug",
      url: "https://jira.example/ORB-12",
      status: "In Progress",
      state: "inProgress",
      worked: null,
      started: null,
      quiet: 4.708333333333333,
    };
    const out = html(responseOf("Jira", answerOf("tickets", "list", [ticket])), "list");
    expect(out).toContain("quiet 4 working days");
    expect(out).not.toContain("4.70");
  });

  it("lists meetings without a Nobody heading or name, in list and timeline", () => {
    const meeting: AskItem = {
      kind: "meeting",
      memberId: null,
      day: "2026-01-13",
      meetingId: 7,
      title: "Sprint review",
      meetingKind: "planning",
      tasks: [],
    };
    for (const view of ["list", "timeline"] as const) {
      const out = html(responseOf("Troop", answerOf("meetings", view, [meeting])), view);
      expect(out, view).toContain("Sprint review");
      expect(out, view).not.toContain("Nobody");
    }
  });
});

describe("periods", () => {
  it("starts 5 working days back across a weekend and a holiday", () => {
    // Wed 14, Tue 13, (Mon 12 holiday), Fri 9, Thu 8, Wed 7.
    expect(periodFor("d5", snap(), NOW)).toEqual({ start: "2026-01-07", end: "2026-01-14" });
  });

  it("counts today when it is a working day, and never reaches back past 366 days", () => {
    expect(periodFor("today", snap(), NOW)).toEqual({ start: "2026-01-14", end: "2026-01-14" });
    expect(periodFor("d30", snap(), NOW).start).toBe("2025-12-16");
    const none = snap({ settings: { ...snap().settings, workWeek: [] } });
    expect(periodFor("d10", none, NOW)).toEqual({ start: "2025-01-14", end: "2026-01-14" });
  });

  it("uses the active sprint's start, or 10 working days when there is none", () => {
    const sprints = [{ id: 1, name: "S", state: "active" as const, startAt: at(5), endAt: at(19) }];
    expect(periodFor("sprint", snap({ sprints }), NOW).start).toBe("2026-01-05");
    expect(periodFor("sprint", snap(), NOW)).toEqual(periodFor("d10", snap(), NOW));
  });
});

describe("respond", () => {
  it("gives a Jira and a GitHub part, groups for both people, and only their items", () => {
    const d = data({ pulls: [pr(1, "Ana", at(13)), pr(2, "Dana", at(13))] });
    d.activity = [];
    const r = respond({ who: [1, 2], what: "work", period: "d5", filter: "all", view: "sideBySide" }, d, NOW);
    if ("error" in r) throw new Error(r.error);
    expect(r.parts.map((p) => p.source)).toEqual(["Jira", "GitHub"]);
    expect(r.parts[1]?.answer.groups.map((g) => g.name)).toEqual(["Ana Levi", "Ben Katz"]);
    expect(r.parts[1]?.answer.items.map((i) => i.memberId)).toEqual([1]);
    expect(r.period.start).toBe("2026-01-07");
  });

  it("gives only Jira blocked tickets for a blocked filter", () => {
    const r = respond({ ...DEFAULT_CHIPS, what: "work", filter: "blocked" }, data(), NOW);
    if ("error" in r) throw new Error(r.error);
    expect(r.parts.map((p) => p.source)).toEqual(["Jira"]);
  });

  it("gives a source for every part, and every allowed combination passes parseQuery", () => {
    const subjects: Chips["what"][] = ["work", ...WHATS];
    for (const what of subjects) {
      for (const filter of FILTERS) {
        for (const view of VIEWS) {
          for (const period of PERIODS) {
            const r = respond({ ...DEFAULT_CHIPS, what, filter, view, period }, data(), NOW);
            expect("error" in r, `${what} ${filter} ${view} ${period}`).toBe(false);
            if ("parts" in r) for (const p of r.parts) expect(["Jira", "GitHub", "Troop"]).toContain(p.source);
          }
        }
      }
    }
    // The raw queries the engine sees are all checked.
    for (const what of WHATS) {
      for (const view of viewsFor(what)) {
        for (const filter of filtersFor(what)) {
          const states = filter === "all" || filter === "quiet" ? [] : [filter];
          const quietDays = filter === "quiet" ? 3 : undefined;
          expect(
            parseQuery({ what, period: { start: "2026-01-07", end: "2026-01-14" }, view, states, quietDays }, members)
              .ok,
          ).toBe(true);
        }
      }
    }
  });

  it("resets a filter or view that the subject does not have", () => {
    expect(fix({ ...DEFAULT_CHIPS, what: "meetings", filter: "blocked", view: "chart" })).toMatchObject({
      filter: "all",
      view: "list",
    });
    expect(filtersFor("work")).toContain("quiet");
    expect(filtersFor("presence")).toEqual(["all"]);
  });
});

describe("parseChips and the route", () => {
  it("returns an error, never a throw, for bad values", () => {
    const base = { who: "team", what: "work", period: "d5", filter: "all", view: "list" };
    const bad: unknown[] = [
      null,
      [],
      "x",
      { ...base, extra: 1 },
      { ...base, who: [] },
      { ...base, who: ["1"] },
      { ...base, what: "sprints" },
      { ...base, period: "year" },
      { ...base, filter: "done" },
      { ...base, view: "pie" },
    ];
    for (const input of bad) expect(parseChips(input), JSON.stringify(input)).toHaveProperty("error");
    expect(parseChips(base)).toEqual({
      chips: { who: "team", what: "work", period: "d5", filter: "all", view: "list" },
    });
  });

  it("answers bad q with 400 and no throw", async () => {
    for (const q of ["not json", "%7B%22what%22%3A%22sprints%22%7D", ""]) {
      const res = GET(new Request(`http://localhost/api/ask?q=${q}`));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error.length).toBeGreaterThan(0);
    }
  });
});

describe("AskAnswer without headings", () => {
  const render = (response: Response, view: View, openId?: string) =>
    renderToStaticMarkup(
      createElement(AskAnswer, {
        response,
        members: members.map((m) => ({ id: m.id, name: m.name })),
        view,
        openId,
      }),
    );
  const noSourceHeading = /<h[2-6][^>]*>[^<]*From (Jira|GitHub)/;
  const period = { start: "2026-01-07", end: "2026-01-14" };
  const answerOf = (what: Answer["query"]["what"], view: View, items: AskItem[]): Answer => ({
    query: { who: "team", what, period, states: [], quietDays: null, view },
    items,
    groups: [],
    reviews: null,
    notes: [],
  });
  const responseOf = (source: "Jira" | "GitHub" | "Troop", answer: Answer): Response => ({
    period,
    parts: [{ source, answer }],
  });

  it("has no From Jira or From GitHub headings in any view, and no empty text", () => {
    for (const view of VIEWS) {
      const r = respond({ ...DEFAULT_CHIPS, what: "work", view }, data(), NOW);
      if ("error" in r) throw new Error(r.error);
      const html = render(r, view);
      expect(html, view).not.toMatch(noSourceHeading);
      expect(html, view).not.toContain("Nothing found");
    }
  });

  it("has no date range and no open-now line, and a one-person list has no name heading", () => {
    const ticketRow: AskItem = {
      kind: "ticket",
      memberId: 1,
      day: "2026-01-12",
      key: "ORB-30",
      worked: null,
      started: null,
      title: "Search",
      url: "https://jira.example/ORB-30",
      status: "In Progress",
      state: "inProgress",
    };
    const html = render(responseOf("Jira", answerOf("tickets", "list", [ticketRow])), "list");
    expect(html).not.toContain("to 14 Jan");
    expect(html).not.toContain("Open now");
    expect(html).not.toMatch(/<h4/);
    expect(html).toContain("ORB-30");
  });

  it("shows ten rows, then 15 more; a row a follow-up names is open even past the tenth", () => {
    const many: AskItem[] = Array.from(
      { length: 25 },
      (_, i): AskItem => ({
        kind: "ticket",
        memberId: 1,
        day: "2026-01-12",
        key: `ORB-${i}`,
        worked: null,
        started: null,
        title: `Ticket ${i}`,
        url: `https://jira.example/ORB-${i}`,
        status: "In Progress",
        state: "inProgress",
      }),
    );
    const html = render(responseOf("Jira", answerOf("tickets", "list", many)), "list");
    expect((html.match(/<details/g) ?? []).length).toBe(10);
    expect(html).toContain("15 more");

    const opened = render(responseOf("Jira", answerOf("tickets", "list", many)), "list", "ticket-ORB-24");
    expect(opened).toMatch(/<details[^>]*data-row="ticket-ORB-24"[^>]*open=""/);
  });

  it("counts a notes sentence once, even when two parts say the same", () => {
    const notes: Answer["notes"] = [{ code: "partialHistory" }];
    const two: Response = {
      period,
      parts: [
        { source: "Jira", answer: { ...answerOf("tickets", "list", []), notes } },
        { source: "GitHub", answer: { ...answerOf("pulls", "list", []), notes } },
      ],
    };
    expect(
      notesOf(
        two,
        members.map((m) => ({ id: m.id, name: m.name })),
      ),
    ).toHaveLength(1);
  });

  it("says no figures in the chart for a person who could not be counted, never none", () => {
    const answer: Answer = {
      ...answerOf("tickets", "chart", []),
      groups: [{ memberId: 1, name: "Ana Levi", counts: null }],
    };
    const html = render(responseOf("Jira", answer), "chart");
    expect(html).toContain("no figures");
    expect(html).not.toContain(">none<");
  });

  it("offers side by side for two people, never for the team or one person, and the chart only for team or two", () => {
    const work = { ...DEFAULT_CHIPS, what: "work" as const };
    expect(viewChoices({ ...work, who: "team" })).not.toContain("sideBySide");
    expect(viewChoices({ ...work, who: "team" })).toContain("chart");
    expect(viewChoices({ ...work, who: [1] })).not.toContain("sideBySide");
    expect(viewChoices({ ...work, who: [1] })).not.toContain("chart");
    expect(viewChoices({ ...work, who: [1, 2] })).toContain("sideBySide");
    expect(viewChoices({ ...work, who: [1, 2] })).toContain("chart");
  });

  it("reads one review or comment in the singular, and two or none in the plural", () => {
    const totals = (reviewsGiven: number, commentsGiven: number): ReviewTotals => ({
      reviewsGiven,
      response: { n: 0, median: null, p85: null },
      responseHours: [],
      commentsGiven,
      commentsReceived: 0,
      unanswered: 0,
      closed: 0,
      hours: { reviewer: 0, author: 0, checks: 0 },
      checksKnown: 0,
      rounds: 0,
      pullsWithChanges: 0,
    });
    const reviewsOf = (reviewsGiven: number, commentsGiven: number, view: View): Response =>
      responseOf("GitHub", {
        ...answerOf("reviews", view, []),
        groups: [{ memberId: 1, name: "Ana Levi", counts: null }],
        reviews: {
          rows: [{ memberId: 1, githubLogin: "ana", ...totals(reviewsGiven, commentsGiven) }],
          total: totals(reviewsGiven, commentsGiven),
        },
      });

    for (const view of ["list", "sideBySide"] as const) {
      const html = render(reviewsOf(1, 1, view), view);
      expect(html, view).toContain("1 comment ·");
      expect(html, view).not.toContain("1 comments");
    }
    expect(render(reviewsOf(0, 2, "list"), "list")).toContain("2 comments ·");

    const chart = render(reviewsOf(1, 1, "chart"), "chart");
    expect(chart).toContain("1 review given");
    expect(chart).not.toContain("1 reviews");
    expect(render(reviewsOf(2, 0, "chart"), "chart")).toContain("2 reviews given");
  });
});

describe("rows open to their facts and actions", () => {
  const period = { start: "2026-01-07", end: "2026-01-14" };
  const page = (items: AskItem[], what: Answer["query"]["what"], openId?: string) => {
    const answer: Answer = {
      query: { who: "team", what, period, states: [], quietDays: null, view: "list" },
      items,
      groups: [],
      reviews: null,
      notes: [],
    };
    const response: Response = { period, parts: [{ source: what === "tickets" ? "Jira" : "GitHub", answer }] };
    return renderToStaticMarkup(
      createElement(AskAnswer, {
        response,
        members: members.map((m) => ({ id: m.id, name: m.name })),
        view: "list",
        openId,
      }),
    );
  };
  const open: AskItem = {
    kind: "ticket",
    memberId: 1,
    day: "2026-01-12",
    key: "ORB-20",
    worked: null,
    started: null,
    title: "Search",
    url: "https://jira.example/ORB-20",
    status: "In Progress",
    state: "inProgress",
  };
  const blocked: AskItem = {
    kind: "ticket",
    memberId: 1,
    day: "2026-01-09",
    key: "ORB-12",
    title: "Login bug",
    url: "https://jira.example/ORB-12",
    status: "Blocked",
    state: "blocked",
    updated: at(12),
    worked: null,
    started: null,
    pull: { title: "Fix login redirect", url: "https://github.example/a/b/pull/9" },
  };

  it("gives a ticket Open in Jira and Copy link, and a pull request Open in GitHub", () => {
    const ticketHtml = page([open], "tickets");
    expect(ticketHtml).toContain("<details");
    expect(ticketHtml).toContain("Open in Jira");
    expect(ticketHtml).toContain("Copy link");

    const pullItem: AskItem = {
      kind: "pull",
      memberId: 1,
      day: "2026-01-12",
      id: "a/b#9",
      title: "Fix login",
      url: "https://github.example/a/b/pull/9",
      state: "inProgress",
      worked: null,
      started: null,
    };
    const pullHtml = page([pullItem], "pulls");
    expect(pullHtml).toContain("<details");
    expect(pullHtml).toContain("Open in GitHub");
  });

  it("gives no Copy link for a sample address", () => {
    const sample = page([{ ...open, url: "#sample-data" }], "tickets");
    expect(sample).toContain("Open in Jira");
    expect(sample).not.toContain("Copy link");
  });

  it("shows a blocked ticket's dates, last update and pull request, and opens the row a follow-up names", () => {
    const html = page([blocked], "tickets");
    expect(html).toContain("Blocked since 9 Jan");
    expect(html).toContain("Last updated 12 Jan");
    expect(html).toContain("Fix login redirect");
    expect(html).not.toMatch(/data-row="ticket-ORB-12"[^>]*open=""/);

    const opened = page([blocked], "tickets", "ticket-ORB-12");
    expect(opened).toMatch(/<details[^>]*data-row="ticket-ORB-12"[^>]*open=""/);
  });

  it("shows a ticket's own pull request once when a joined pull request is the same one", () => {
    const joined: AskItem = {
      kind: "pull",
      memberId: 1,
      day: "2026-01-12",
      id: "a/b#9",
      title: "Fix login redirect",
      url: "https://github.example/a/b/pull/9",
      state: "inProgress",
      issueKey: "ORB-12",
      worked: null,
      started: null,
    };
    const html = page([blocked, joined], "tickets");
    expect(html.split("Fix login redirect").length - 1).toBe(1);
  });

  it("gives a meeting its open tasks", () => {
    const todo: AskItem = {
      kind: "task",
      memberId: 1,
      day: "2026-01-13",
      pointId: 3,
      meetingId: 7,
      title: "Sprint review",
      text: "Write the demo",
      done: false,
      who: "Ana Levi",
    };
    const meetingItem: AskItem = {
      kind: "meeting",
      memberId: null,
      day: "2026-01-13",
      meetingId: 7,
      title: "Sprint review",
      meetingKind: "planning",
      tasks: [todo],
    };
    const meetingHtml = page([meetingItem], "meetings");
    expect(meetingHtml).toContain(formatDay("2026-01-13"));
    expect(meetingHtml).toContain("Write the demo");
    expect(meetingHtml).toContain("Open meeting");
  });

  it("animates rows only inside the no-preference media query", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const rule = css.indexOf(".ask-row {");
    expect(rule).toBeGreaterThan(-1);
    expect(css.split(".ask-row {").length - 1).toBe(1);
    const start = css.lastIndexOf("@media", rule);
    const between = css.slice(start, rule);
    expect(between).toContain("(prefers-reduced-motion: no-preference)");
    expect(between).not.toContain("}");
    expect(css.slice(rule, rule + 200)).toContain("animation-fill-mode: backwards");
  });
});
