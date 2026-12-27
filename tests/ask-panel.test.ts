import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/ask/route";
import { AskAnswer } from "@/components/ask-answer";
import { type AnswerData, parseQuery, VIEWS, WHATS } from "@/lib/ask";
import {
  type Chips,
  DEFAULT_CHIPS,
  FILTERS,
  filtersFor,
  fix,
  PERIODS,
  parseChips,
  periodFor,
  respond,
  viewsFor,
} from "@/lib/ask-panel";
import { paletteItems } from "@/lib/palette";
import type { Ticket } from "@/lib/tickets";
import type { Member, PullRequest, Snapshot } from "@/lib/types";
import { understand } from "@/lib/understand";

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
    expect(understood("open sprint")).toMatchObject({ kind: "go", item: { href: "/planner" } });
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
    expect(u).toEqual({ kind: "ask", chips: { who: [4], what: "work" } });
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
      chips: { who: [1, 2], what: "work", period: "d5", view: "sideBySide" },
    });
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
            if ("parts" in r) for (const p of r.parts) expect(["Jira", "GitHub", "Muster"]).toContain(p.source);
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

describe("AskAnswer", () => {
  it("shows the source in every view, also with no items", () => {
    for (const view of VIEWS) {
      const chips: Chips = { ...DEFAULT_CHIPS, what: "work", view };
      const r = respond(chips, data(), NOW);
      if ("error" in r) throw new Error(r.error);
      const html = renderToStaticMarkup(
        createElement(AskAnswer, { response: r, members: members.map((m) => ({ id: m.id, name: m.name })), view }),
      );
      expect(html, view).toContain("From Jira");
      expect(html, view).toContain("From GitHub");
      expect(html, view).toContain("Nothing found for this period.");
    }
  });
});
