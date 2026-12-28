import { describe, expect, it } from "vitest";
import type {
  Answer,
  MeetingItem,
  PresenceItem,
  PullItem,
  Query,
  State,
  TaskItem,
  TicketItem,
  View,
  What,
} from "@/lib/ask";
import { type Chips, DEFAULT_CHIPS, type Part, type Response } from "@/lib/ask-panel";
import { asText, followUps, summary } from "@/lib/ask-summary";
import { formatDay } from "@/lib/dates";
import type { PresenceStatus, ReviewFigures, ReviewTotals } from "@/lib/types";

const period = { start: "2026-01-07", end: "2026-01-14" };
const names = [
  { id: 1, name: "Ana Levi" },
  { id: 2, name: "Ben Katz" },
  { id: 3, name: "Dana Cohen" },
];

const query = (what: What, view: View = "list"): Query => ({
  who: "team",
  what,
  period,
  states: [],
  quietDays: null,
  view,
});
const answerOf = (what: What, items: Answer["items"], over: Partial<Answer> = {}): Answer => ({
  query: query(what),
  items,
  groups: [],
  reviews: null,
  notes: [],
  ...over,
});
const part = (source: Part["source"], answer: Answer): Part => ({ source, answer });
const responseOf = (...parts: Part[]): Response => ({ period, parts });

const ticket = (key: string, state: State, over: Partial<TicketItem> = {}): TicketItem => ({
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
const pull = (id: string, state: "finished" | "inProgress", over: Partial<PullItem> = {}): PullItem => ({
  kind: "pull",
  memberId: 1,
  day: "2026-01-12",
  id,
  title: `PR ${id}`,
  url: `https://github.example/a/b/pull/${id}`,
  state,
  worked: null,
  started: null,
  ...over,
});
const task = (pointId: number, done: boolean): TaskItem => ({
  kind: "task",
  memberId: 1,
  day: "2026-01-12",
  pointId,
  meetingId: 7,
  title: "Sprint review",
  text: `Task ${pointId}`,
  done,
  who: "Ana Levi",
});
const meeting = (meetingId: number, tasks: TaskItem[]): MeetingItem => ({
  kind: "meeting",
  memberId: null,
  day: "2026-01-13",
  meetingId,
  title: `Meeting ${meetingId}`,
  meetingKind: "planning",
  tasks,
});
const presence = (status: PresenceStatus, memberId = 1): PresenceItem => ({
  kind: "presence",
  memberId,
  day: "2026-01-12",
  status,
});
const rev = (memberId: number, reviewsGiven: number, commentsGiven: number, unanswered: number): ReviewFigures =>
  ({ memberId, reviewsGiven, commentsGiven, commentsReceived: 0, unanswered }) as ReviewFigures;
const reviewsOf = (rows: ReviewFigures[]): Answer["reviews"] => ({ rows, total: {} as ReviewTotals });
const chipsFor = (over: Partial<Chips>): Chips => ({ ...DEFAULT_CHIPS, ...over });

describe("sorted sentences", () => {
  const sortedOf = (sort: Response["sort"], limit: number | null, items: TicketItem[]): Response => ({
    ...responseOf(part("Jira", answerOf("tickets", items))),
    sort,
    limit,
  });

  it("names the one longest row with its working days", () => {
    const r = sortedOf("longest", 1, [ticket("ORB-12", "inProgress", { memberId: 3, worked: 14 })]);
    expect(summary(r, [3], names)).toBe("Dana Cohen: longest ORB-12, 14 working days.");
  });

  it("counts the rows for more than one, as 5 longest", () => {
    const r = sortedOf("longest", 5, [
      ticket("ORB-1", "inProgress", { worked: 9 }),
      ticket("ORB-2", "finished", { worked: 4 }),
    ]);
    expect(summary(r, "team", names)).toBe("Team: 2 longest.");
  });

  it("says the oldest with its start day, and the most recent with its day", () => {
    const oldest = sortedOf("oldest", 1, [ticket("ORB-12", "inProgress", { memberId: 3, started: "2026-01-02" })]);
    expect(summary(oldest, [3], names)).toBe("Dana Cohen: oldest ORB-12, started 2 Jan.");
    const recent = sortedOf("recent", 1, [ticket("ORB-12", "inProgress", { memberId: 3, day: "2026-01-13" })]);
    expect(summary(recent, [3], names)).toBe("Dana Cohen: most recent ORB-12, 13 Jan.");
  });

  it("says when no work can be measured", () => {
    const r = sortedOf("longest", 1, [ticket("ORB-12", "blocked", { worked: null })]);
    expect(summary(r, "team", names)).toBe("No work with a known start date.");
  });

  it("says nothing was found, not that no start date is known, when there is no work at all", () => {
    expect(summary(sortedOf("longest", 1, []), "team", names)).toBe("Nothing found for this period.");
    expect(summary(sortedOf("oldest", null, []), [3], names)).toBe("Nothing found for this period.");
  });

  it("copies the shown sorted rows only, in order, with their days", () => {
    const r = sortedOf("longest", 2, [
      ticket("ORB-1", "inProgress", { worked: 9 }),
      ticket("ORB-2", "finished", { worked: 4 }),
      ticket("ORB-3", "finished", { worked: 1 }),
    ]);
    const text = asText(summary(r, "team", names), r, names);
    expect(text.split("\n")).toEqual([
      "Team: 2 longest.",
      "- ORB-1 Title ORB-1: Ana Levi, in progress, 9 working days https://jira.example/ORB-1",
      "- ORB-2 Title ORB-2: Ana Levi, finished, 4 working days https://jira.example/ORB-2",
    ]);
  });
});

describe("summary sentences", () => {
  it("opens work with one count per state, a ticket and its pull requests counted once", () => {
    const r = responseOf(
      part(
        "Jira",
        answerOf("tickets", [
          ticket("A-1", "finished"),
          ticket("A-2", "finished"),
          ticket("A-3", "finished"),
          ticket("A-4", "blocked"),
        ]),
      ),
      part("GitHub", answerOf("pulls", [pull("1", "inProgress"), pull("2", "inProgress")])),
    );
    expect(summary(r, "team", names)).toBe("Team: 3 finished, 2 in progress, 1 blocked.");
  });

  it("says open for tasks, not in progress", () => {
    const r = responseOf(
      part("Troop", answerOf("tasks", [task(1, true), task(2, true), task(3, false), task(4, false), task(5, false)])),
    );
    expect(summary(r, "team", names)).toBe("Team: 2 finished, 3 open.");
  });

  it("counts presence in days, for the person chosen", () => {
    const r = responseOf(
      part(
        "Troop",
        answerOf("presence", [presence("office"), presence("office"), presence("office"), presence("remote")]),
      ),
    );
    expect(summary(r, [1], names)).toBe("Ana Levi: 3 office days, 1 remote day.");
  });

  it("counts meetings and their tasks", () => {
    const r = responseOf(
      part(
        "Troop",
        answerOf("meetings", [
          meeting(7, [task(1, false), task(2, true)]),
          meeting(8, [task(3, false), task(4, false), task(5, false), task(6, false)]),
          meeting(9, []),
          meeting(10, []),
        ]),
      ),
    );
    expect(summary(r, "team", names)).toBe("Team: 4 meetings, 6 tasks.");
  });

  it("sums review figures and leaves out zero ones", () => {
    const r = responseOf(
      part("GitHub", answerOf("reviews", [], { reviews: reviewsOf([rev(1, 3, 2, 1), rev(2, 2, 1, 0)]) })),
    );
    expect(summary(r, "team", names)).toBe("Team: 5 reviews given, 3 comments given, 1 unanswered.");
    const none = responseOf(part("GitHub", answerOf("reviews", [], { reviews: reviewsOf([rev(1, 2, 0, 0)]) })));
    expect(summary(none, "team", names)).toBe("Team: 2 reviews given.");
  });

  it("says nothing was found when there is nothing to count", () => {
    expect(summary(responseOf(part("Jira", answerOf("tickets", []))), "team", names)).toBe(
      "Nothing found for this period.",
    );
  });

  it("says nothing is open now when only open work was asked for", () => {
    const openOnly = answerOf("tickets", [], { query: { ...query("tickets"), states: ["blocked"] } });
    expect(summary(responseOf(part("Jira", openOnly)), "team", names)).toBe("Nothing open now.");
  });

  it("says a source has no data, in a sentence", () => {
    const r = responseOf(part("Jira", answerOf("tickets", [], { notes: [{ code: "noData" }] })));
    expect(summary(r, "team", names)).toBe("Jira has no data for this question yet.");
  });

  it("says GitHub is not connected when only GitHub is asked, and no data when Jira is empty too", () => {
    const off = responseOf(part("GitHub", answerOf("reviews", [], { notes: [{ code: "notConnected" }] })));
    expect(summary(off, "team", names)).toBe("GitHub is not connected.");
    const both = responseOf(
      part("Jira", answerOf("tickets", [], { notes: [{ code: "noData" }] })),
      part("GitHub", answerOf("pulls", [], { notes: [{ code: "notConnected" }] })),
    );
    expect(summary(both, "team", names)).toBe("Jira has no data for this question yet. GitHub is not connected.");
  });

  it("says the account is not linked, and never counts it as zero", () => {
    const unlinked = (memberIds: number[]) =>
      responseOf(part("Jira", answerOf("tickets", [], { notes: [{ code: "notLinked", memberIds }] })));
    expect(summary(unlinked([1, 2, 3]), "team", names)).toBe("Team has no Jira account linked.");
    expect(summary(unlinked([1]), [1], names)).toBe("Ana Levi has no Jira account linked.");
    expect(summary(unlinked([1, 2]), [1, 2], names)).toBe("Ana Levi and Ben Katz have no Jira account linked.");

    // Ana is not linked but Ben is: only Ben's work is counted.
    const notes: Answer["notes"] = [{ code: "notLinked", memberIds: [1] }];
    const some = responseOf(part("Jira", answerOf("tickets", [ticket("A-1", "finished", { memberId: 2 })], { notes })));
    expect(summary(some, [1, 2], names)).toBe("Ana Levi and Ben Katz: 1 finished.");
  });
});

describe("follow-ups", () => {
  it("asks why the blocked ticket with the earliest day is stuck", () => {
    const r = responseOf(
      part(
        "Jira",
        answerOf("tickets", [
          ticket("ORB-12", "blocked", { day: "2026-01-09" }),
          ticket("ORB-3", "blocked", { day: "2026-01-06" }),
          ticket("ORB-7", "inProgress", { day: "2026-01-01" }),
        ]),
      ),
    );
    expect(followUps(DEFAULT_CHIPS, r, names)).toEqual([
      { kind: "stuck", id: "ticket-ORB-3", label: "Why is ORB-3 stuck?" },
    ]);
  });

  it("asks why only a blocked ticket that the sorted rows show is stuck", () => {
    const r: Response = {
      ...responseOf(
        part(
          "Jira",
          answerOf("tickets", [
            ticket("ORB-3", "blocked", { day: "2026-01-06", worked: 2 }),
            ticket("ORB-12", "blocked", { day: "2026-01-09", worked: 9 }),
          ]),
        ),
      ),
      sort: "longest",
      limit: 1,
    };
    // ORB-3 has the earlier day, but only ORB-12 (the longest) is on screen.
    expect(followUps(DEFAULT_CHIPS, r, names)).toEqual([
      { kind: "stuck", id: "ticket-ORB-12", label: "Why is ORB-12 stuck?" },
    ]);
  });

  it("gives no stuck question when the one row shown is not blocked", () => {
    const r: Response = {
      ...responseOf(
        part(
          "Jira",
          answerOf("tickets", [
            ticket("ORB-3", "blocked", { worked: 2 }),
            ticket("ORB-7", "inProgress", { worked: 9 }),
          ]),
        ),
      ),
      sort: "longest",
      limit: 1,
    };
    expect(followUps(DEFAULT_CHIPS, r, names)).toEqual([]);
  });

  it("compares two people side by side with the sort and limit cleared, so both show their rows", () => {
    const sortedChips = chipsFor({ who: [1], sort: "longest", limit: 1 });
    const r: Response = { ...responseOf(part("Jira", answerOf("tickets", []))), sort: "longest", limit: 1 };
    expect(followUps(sortedChips, r, names)).toEqual([
      {
        kind: "compare",
        label: "Compare with Ben Katz",
        chips: { ...sortedChips, who: [1, 2], view: "sideBySide", sort: null, limit: null },
      },
    ]);
  });

  it("compares one chosen person with the next in name order, wrapping, in side by side", () => {
    const r = responseOf(part("Jira", answerOf("tickets", [])));
    const ana = chipsFor({ who: [1] });
    expect(followUps(ana, r, names)).toEqual([
      {
        kind: "compare",
        label: "Compare with Ben Katz",
        chips: { ...ana, who: [1, 2], view: "sideBySide", sort: null, limit: null },
      },
    ]);
    const dana = chipsFor({ who: [3], what: "tickets", view: "list" });
    expect(followUps(dana, r, names)[0]).toMatchObject({ kind: "compare", label: "Compare with Ana Levi" });
  });

  it("gives none when the condition fails, and at most two", () => {
    const empty = responseOf(part("Jira", answerOf("tickets", [])));
    expect(followUps(DEFAULT_CHIPS, empty, names)).toEqual([]);
    expect(followUps(chipsFor({ who: [1, 2] }), empty, names)).toEqual([]);

    const both = responseOf(part("Jira", answerOf("tickets", [ticket("ORB-1", "blocked")])));
    const out = followUps(chipsFor({ who: [1] }), both, names);
    expect(out.map((f) => f.kind)).toEqual(["stuck", "compare"]);
    expect(out.length).toBeLessThanOrEqual(2);
  });
});

describe("asText", () => {
  it("starts with the sentence and lists only the given items, with person, state and https links", () => {
    const blockedOnly = responseOf(part("Jira", answerOf("tickets", [ticket("A-1", "blocked", { memberId: 2 })])));
    const sentence = summary(blockedOnly, "team", names);
    const text = asText(sentence, blockedOnly, names);
    const lines = text.split("\n");
    expect(lines[0]).toBe(sentence);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("A-1");
    expect(lines[1]).toContain("Ben Katz");
    expect(lines[1]).toContain("blocked");
    expect(lines[1]).toContain("https://jira.example/A-1");
  });

  it("never includes sample links", () => {
    const r = responseOf(part("Jira", answerOf("tickets", [ticket("A-2", "finished", { url: "#sample-data" })])));
    const text = asText(summary(r, "team", names), r, names);
    expect(text).not.toContain("#sample-data");
    expect(text).not.toContain("http");
  });

  it("gives each presence day, task and meeting line its date", () => {
    const offices = responseOf(
      part(
        "Troop",
        answerOf("presence", [
          { ...presence("office"), day: "2026-01-12" },
          { ...presence("office"), day: "2026-01-13" },
        ]),
      ),
    );
    const [, first, second] = asText("s", offices, names).split("\n");
    expect(first).toBe(`- Ana Levi: office, ${formatDay("2026-01-12")}`);
    expect(second).toBe(`- Ana Levi: office, ${formatDay("2026-01-13")}`);
    expect(first).not.toBe(second);

    const tasks = responseOf(part("Troop", answerOf("tasks", [task(1, false)])));
    expect(asText("s", tasks, names).split("\n")[1]).toBe(`- Task 1: Ana Levi, open, ${formatDay("2026-01-12")}`);

    const meets = responseOf(part("Troop", answerOf("meetings", [meeting(7, [task(1, false)])])));
    expect(asText("s", meets, names).split("\n")[1]).toBe(`- Meeting 7: 1 to do, ${formatDay("2026-01-13")}`);
  });

  it("copies a ticket and its pull request as one line, as the screen shows them, with both links", () => {
    const linked = responseOf(
      part("Jira", answerOf("tickets", [ticket("A-1", "finished", { status: "Done" })])),
      part("GitHub", answerOf("pulls", [pull("1", "inProgress", { issueKey: "A-1" })])),
    );
    const text = asText(summary(linked, "team", names), linked, names);
    expect(text.split("\n")).toEqual([
      "Team: 1 in progress.",
      "- A-1 Title A-1: Ana Levi, in progress https://jira.example/A-1 https://github.example/a/b/pull/1",
    ]);

    const sorted: Response = { ...linked, sort: "recent", limit: null };
    expect(asText(summary(sorted, "team", names), sorted, names).split("\n")[1]).toBe(
      "- A-1 Title A-1: Ana Levi, in progress https://jira.example/A-1 https://github.example/a/b/pull/1",
    );
  });

  it("says one review and one comment in the singular", () => {
    const rows = [{ ...rev(1, 1, 1, 0), commentsReceived: 1 }];
    const r = responseOf(part("GitHub", answerOf("reviews", [], { reviews: reviewsOf(rows) })));
    expect(asText("s", r, names).split("\n")[1]).toBe(
      "- Ana Levi: 1 review given, 1 comment given, 1 comment received, 0 unanswered",
    );
  });
});
