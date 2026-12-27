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
import { asText, filterResponse, followUps, summary, tiles } from "@/lib/ask-summary";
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

describe("summary sentences", () => {
  it("opens work with tickets and pull requests, never added together", () => {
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
    expect(summary(r, "team", names)).toBe("Team: tickets 3 finished, 1 blocked; pull requests 2 in progress.");
  });

  it("says open for tasks, not in progress", () => {
    const r = responseOf(
      part("Muster", answerOf("tasks", [task(1, true), task(2, true), task(3, false), task(4, false), task(5, false)])),
    );
    expect(summary(r, "team", names)).toBe("Team: tasks 2 finished, 3 open.");
  });

  it("counts presence in days, for the person chosen", () => {
    const r = responseOf(
      part(
        "Muster",
        answerOf("presence", [presence("office"), presence("office"), presence("office"), presence("remote")]),
      ),
    );
    expect(summary(r, [1], names)).toBe("Ana Levi: 3 office days, 1 remote day.");
  });

  it("counts meetings and their tasks", () => {
    const r = responseOf(
      part(
        "Muster",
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

  it("says nothing to show when there is nothing to count", () => {
    expect(summary(responseOf(part("Jira", answerOf("tickets", []))), "team", names)).toBe("Team: nothing to show.");
  });

  it("says a source has no data, in a sentence", () => {
    const r = responseOf(part("Jira", answerOf("tickets", [], { notes: [{ code: "noData" }] })));
    expect(summary(r, "team", names)).toBe("Jira has no data for this question yet.");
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
    expect(summary(some, [1, 2], names)).toBe("Ana Levi and Ben Katz: tickets 1 finished.");
  });
});

describe("count tiles", () => {
  it("gives one tile per source and state, with counts equal to the items, and no zero tiles", () => {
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
    );
    expect(tiles(r).map((t) => [t.id, t.source, t.count, t.label])).toEqual([
      ["tickets-finished", "Jira", 3, "3 finished tickets"],
      ["tickets-blocked", "Jira", 1, "1 blocked ticket"],
    ]);
  });

  it("counts every item, also above 100", () => {
    const many = Array.from({ length: 150 }, (_, i) => ticket(`B-${i}`, "finished"));
    const [tile] = tiles(responseOf(part("Jira", answerOf("tickets", many))));
    expect(tile).toMatchObject({ count: 150, label: "150 finished tickets" });
  });

  it("never adds tickets and pull requests together", () => {
    const r = responseOf(
      part("Jira", answerOf("tickets", [ticket("A-1", "finished")])),
      part("GitHub", answerOf("pulls", [pull("1", "finished"), pull("2", "finished")])),
    );
    expect(tiles(r).map((t) => [t.id, t.count])).toEqual([
      ["tickets-finished", 1],
      ["pulls-finished", 2],
    ]);
  });

  it("gives presence, meeting and review tiles for their own subjects", () => {
    const pres = responseOf(part("Muster", answerOf("presence", [presence("office"), presence("remote")])));
    expect(tiles(pres).map((t) => t.label)).toEqual(["1 office day", "1 remote day"]);

    const meets = responseOf(
      part("Muster", answerOf("meetings", [meeting(7, [task(1, false)]), meeting(8, [task(2, true)])])),
    );
    expect(tiles(meets)).toEqual([
      { id: "meetings-open", source: "Muster", key: "open", count: 1, label: "1 meeting with open tasks" },
    ]);

    const reviews = responseOf(
      part("GitHub", answerOf("reviews", [], { reviews: reviewsOf([rev(1, 3, 0, 1), rev(2, 0, 0, 0)]) })),
    );
    expect(tiles(reviews).map((t) => [t.id, t.count])).toEqual([
      ["reviews-given", 3],
      ["reviews-unanswered", 1],
    ]);
  });
});

describe("filterResponse", () => {
  const r = responseOf(
    part("Jira", answerOf("tickets", [ticket("A-1", "blocked"), ticket("A-2", "finished"), ticket("A-3", "blocked")])),
    part("GitHub", answerOf("pulls", [pull("1", "inProgress")])),
  );

  it("keeps only the tile's part and its matching items", () => {
    const out = filterResponse(r, "tickets-blocked");
    expect(out.parts.map((p) => p.source)).toEqual(["Jira"]);
    expect(out.parts[0]?.answer.items.map((i) => (i.kind === "ticket" ? i.key : ""))).toEqual(["A-1", "A-3"]);
  });

  it("changes nothing for null or an unknown id", () => {
    expect(filterResponse(r, null)).toBe(r);
    expect(filterResponse(r, "nope-nothing")).toBe(r);
  });

  it("keeps the open tasks, and the review rows with a figure", () => {
    const tasks = responseOf(part("Muster", answerOf("tasks", [task(1, true), task(2, false)])));
    const open = filterResponse(tasks, "tasks-inProgress");
    expect(open.parts[0]?.answer.items.map((i) => (i.kind === "task" ? i.pointId : 0))).toEqual([2]);

    const reviews = responseOf(
      part("GitHub", answerOf("reviews", [], { reviews: reviewsOf([rev(1, 3, 0, 0), rev(2, 1, 0, 2)]) })),
    );
    const unanswered = filterResponse(reviews, "reviews-unanswered");
    expect(unanswered.parts[0]?.answer.reviews?.rows.map((x) => x.memberId)).toEqual([2]);
  });
});

describe("followUps", () => {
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

  it("compares one chosen person with the next in name order, wrapping, in side by side", () => {
    const r = responseOf(part("Jira", answerOf("tickets", [])));
    const ana = chipsFor({ who: [1] });
    expect(followUps(ana, r, names)).toEqual([
      {
        kind: "compare",
        label: "Compare with Ben Katz",
        chips: { ...ana, who: [1, 2], view: "sideBySide" },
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
    const r = responseOf(
      part(
        "Jira",
        answerOf("tickets", [
          ticket("A-1", "blocked", { memberId: 2 }),
          ticket("A-2", "finished", { memberId: 1, url: "#sample-data" }),
        ]),
      ),
    );
    const sentence = summary(r, "team", names);
    const text = asText(sentence, filterResponse(r, "tickets-blocked"), names);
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
        "Muster",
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

    const tasks = responseOf(part("Muster", answerOf("tasks", [task(1, false)])));
    expect(asText("s", tasks, names).split("\n")[1]).toBe(`- Task 1: Ana Levi, open, ${formatDay("2026-01-12")}`);

    const meets = responseOf(part("Muster", answerOf("meetings", [meeting(7, [task(1, false)])])));
    expect(asText("s", meets, names).split("\n")[1]).toBe(`- Meeting 7: 1 to do, ${formatDay("2026-01-13")}`);
  });
});
