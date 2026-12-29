import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ToolResult } from "@/lib/ask-tools";
import type { MeetingRow } from "@/lib/meetings/store";
import type { Issue, MeetingPoint, Member, PullActivity, PullRequest, Snapshot, Transition, Voice } from "@/lib/types";

const dir = mkdtempSync(join(tmpdir(), "muster-ask-tools-"));
let tools: typeof import("@/lib/ask-tools");
const now = new Date("2026-03-10T12:00:00Z");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  tools = await import("@/lib/ask-tools");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const member = (id: number, name: string, active = true) =>
  ({
    id,
    name,
    role: "Developer",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active,
  }) as Member;
const members = [
  { ...member(1, "Ana Levi"), jiraAccountId: "jira-ana", githubLogin: "ana-l" },
  { ...member(2, "Dana Cohen"), jiraAccountId: "jira-dana", githubLogin: "Dana-C" },
  member(3, "Old One", false),
];
const rowsOf = (r: ToolResult) => {
  if (!("rows" in r)) throw new Error(r.error);
  return r.rows;
};
const oneDecimal = (v: unknown) => v === null || (typeof v === "number" && Number(v.toFixed(1)) === v);

const issue = (key: string, status: string, assigneeId: string, createdAt: string, resolvedAt: string | null = null) =>
  ({
    key,
    summary: `Work on ${key}`,
    type: "Task",
    status,
    statusCategory: status === "Done" ? "done" : status === "To Do" ? "todo" : "doing",
    assigneeId,
    points: null,
    createdAt,
    resolvedAt,
    sprintId: null,
    url: `https://jira.example/browse/${key}`,
  }) as Issue;
const move = (issueKey: string, at: string, from: string, to: string): Transition => ({ issueKey, at, from, to });
const pullOf = (n: number, author: string, createdAt: string, mergedAt: string | null) =>
  ({
    id: `x/repo#${n}`,
    repo: "x/repo",
    number: n,
    title: `Change ${n}`,
    author,
    createdAt,
    firstReviewAt: null,
    mergedAt,
    closedAt: null,
    additions: 10,
    deletions: 2,
    draft: false,
    issueKey: null,
    url: `https://github.com/x/repo/pull/${n}`,
  }) as PullRequest;
const reviewed = (pullId: string, author: string, at: string): PullActivity => ({
  pullId,
  readyAt: null,
  requests: [],
  reviews: [{ author, state: "approved", at }],
  comments: [],
  commits: [],
});

const meeting = (id: number, title: string, day: string, people: number[], summary = "") =>
  ({ id, title, day, kind: "standup", summary, people }) as unknown as MeetingRow;
const point = (p: Partial<MeetingPoint> & Pick<MeetingPoint, "id" | "meetingId" | "kind" | "text">) =>
  ({
    voiceId: null,
    memberId: null,
    owner: "",
    line: null,
    done: false,
    auto: false,
    ...p,
  }) as MeetingPoint;

/** Stored data as the tools see it. Voice 1 is confirmed for Dana; voice 2 is only suggested for Ana. */
function fixture() {
  return {
    snapshot: {
      members,
      presence: [{ memberId: 1, day: "2026-03-04", status: "office" }],
      holidays: [],
      issues: [
        issue("ORB-1", "In Progress", "jira-dana", "2026-03-02T12:00:00Z"),
        issue("ORB-2", "Done", "jira-ana", "2026-03-02T12:00:00Z", "2026-03-04T12:00:00Z"),
        issue("ORB-3", "Done", "jira-dana", "2026-03-02T12:00:00Z", "2026-03-09T12:00:00Z"),
        issue("ORB-4", "To Do", "jira-ana", "2026-03-05T12:00:00Z"),
        issue("ORB-5", "To Do", "jira-dana", "2026-03-02T12:00:00Z"),
        issue("ORB-6", "In Review", "jira-ana", "2026-03-01T12:00:00Z"),
      ],
      // ORB-3 starts in the span and finishes after it; ORB-5 went back to To Do; ORB-6 went straight to review.
      transitions: [
        move("ORB-1", "2026-03-02T12:00:00Z", "To Do", "In Progress"),
        move("ORB-2", "2026-03-02T12:00:00Z", "To Do", "In Progress"),
        move("ORB-2", "2026-03-04T12:00:00Z", "In Progress", "Done"),
        move("ORB-3", "2026-03-03T12:00:00Z", "To Do", "In Progress"),
        move("ORB-3", "2026-03-09T12:00:00Z", "In Progress", "Done"),
        move("ORB-5", "2026-03-03T12:00:00Z", "To Do", "In Progress"),
        move("ORB-5", "2026-03-04T12:00:00Z", "In Progress", "To Do"),
        move("ORB-6", "2026-03-04T12:00:00Z", "To Do", "In Review"),
      ],
      // Pull 1 is by a login that differs in case; pull 2 was opened in February and merged in the span.
      pulls: [
        pullOf(1, "dana-c", "2026-03-03T12:00:00Z", "2026-03-05T12:00:00Z"),
        pullOf(2, "ANA-L", "2026-02-25T12:00:00Z", "2026-03-04T12:00:00Z"),
        pullOf(3, "ana-l", "2026-03-03T12:00:00Z", null),
      ],
      sprints: [],
      settings: {
        devStatuses: ["In Progress"],
        reviewStatuses: ["In Review"],
        doneStatuses: ["Done"],
        blockedStatuses: ["Blocked"],
        workWeek: [1, 2, 3, 4, 5],
      },
    } as unknown as Snapshot,
    activity: [
      reviewed("x/repo#1", "ana-l", "2026-03-04T12:00:00Z"),
      reviewed("x/repo#2", "dana-c", "2026-03-03T12:00:00Z"),
    ],
    meetings: [
      meeting(1, "Release sync", "2026-03-02", [2], "We ship on Thursday."),
      meeting(2, "Retro", "2026-03-09", [1]),
    ],
    voices: [
      { id: 1, meetingId: 1, label: "", memberId: 2, name: "", suggested: false },
      { id: 2, meetingId: 1, label: "", memberId: 1, name: "", suggested: true },
    ] as Voice[],
    points: [
      point({ id: 1, meetingId: 1, kind: "todo", text: "Write the runbook", memberId: 1, line: 4 }),
      point({ id: 2, meetingId: 1, kind: "todo", text: "Cut the branch", voiceId: 1 }),
      point({ id: 3, meetingId: 1, kind: "todo", text: "Tag it", voiceId: 2, done: true }),
      point({ id: 4, meetingId: 1, kind: "decision", text: "Ship on Thursday", memberId: 1 }),
    ],
    words: [{ id: 1, heard: "jra", word: "Jira" }],
    notes: [
      { id: 1, day: "2026-03-01", at: 0, topic: "release", text: "Freeze on Thursday" },
      { id: 2, day: "2026-03-05", at: 0, topic: "hiring", text: "Two openings" },
    ],
  };
}

describe("runTool refuses what it should not run", () => {
  const data = fixture();

  it("names a tool that does not exist", () => {
    expect(tools.runTool("delete_all", {}, data, now)).toEqual({ error: "There is no tool named delete_all." });
    expect(tools.runTool(undefined, {}, data, now)).toMatchObject({ error: expect.any(String) });
  });

  it("refuses arguments that are not an object, or an argument the tool does not take", () => {
    expect(tools.runTool("people", "all", data, now)).toEqual({ error: "The arguments must be an object." });
    expect(tools.runTool("people", ["x"], data, now)).toEqual({ error: "The arguments must be an object." });
    expect(tools.runTool("people", { limit: 5 }, data, now)).toEqual({ error: "people takes no argument limit." });
  });

  it("refuses a day that is not a day, and a range that starts after it ends", () => {
    expect(tools.runTool("meetings", { from: "2026-3-1" }, data, now)).toEqual({
      error: "from must be a day as YYYY-MM-DD.",
    });
    expect(tools.runTool("meetings", { from: "2026-03-09", to: "2026-03-01" }, data, now)).toEqual({
      error: "from is after to.",
    });
  });

  it("refuses a person who is not on the team, with the name", () => {
    expect(tools.runTool("tasks", { person: "Nobody" }, data, now)).toEqual({
      error: "No one named Nobody is on the team.",
    });
  });

  it("needs both days for presence and review figures, and at most 92 days of presence", () => {
    expect(tools.runTool("presence", { from: "2026-03-01" }, data, now)).toEqual({
      error: "from and to are needed, as YYYY-MM-DD.",
    });
    expect(tools.runTool("presence", { from: "2026-01-01", to: "2026-12-31" }, data, now)).toEqual({
      error: "Ask for at most 92 days at a time.",
    });
  });

  it("refuses a meeting id that is not one of the meetings", () => {
    expect(tools.runTool("meeting", { id: "abc" }, data, now)).toEqual({
      error: "id must be a meeting id from a meetings result.",
    });
    expect(tools.runTool("meeting", { id: 99 }, data, now)).toEqual({ error: "There is no meeting with id 99." });
  });

  it("needs words to search transcripts for", () => {
    expect(tools.runTool("transcripts", {}, data, now)).toEqual({
      error: "text is needed: the words to find in the transcripts.",
    });
  });
});

describe("runTool reads the stored rows", () => {
  const data = fixture();

  it("lists the active people, with a ref and a link to each", () => {
    const r = tools.runTool("people", {}, data, now);
    expect(r).toMatchObject({ total: 2 });
    if (!("rows" in r)) throw new Error("no rows");
    expect(r.rows.map((x) => [x.ref, x.href, x.label])).toEqual([
      ["person:1", "/people/1", "Ana Levi"],
      ["person:2", "/people/2", "Dana Cohen"],
    ]);
  });

  it("filters meetings by person and by span, and counts the rows it returns", () => {
    const dana = tools.runTool("meetings", { person: "Dana Cohen" }, data, now);
    expect(dana).toMatchObject({ total: 1 });
    expect(dana).toMatchObject({ rows: [{ ref: "meeting:1", href: "/meetings/1", title: "Release sync" }] });
    const march = tools.runTool("meetings", { from: "2026-03-05", to: "2026-03-31" }, data, now);
    expect(march).toMatchObject({ total: 1, rows: [{ ref: "meeting:2" }] });
  });

  it("gives the summary of one meeting first, then its points with the done ones last", () => {
    expect(tools.runTool("meeting", { id: 1 }, data, now)).toMatchObject({
      total: 5,
      rows: [
        { ref: "meeting:1", href: "/meetings/1", title: "Release sync", summary: "We ship on Thursday." },
        { ref: "point:1", href: "/meetings/1#l4", text: "Write the runbook", owner: "Ana Levi" },
        { ref: "point:2", href: "/meetings/1", text: "Cut the branch", owner: "Dana Cohen" },
        { ref: "point:4", text: "Ship on Thursday" },
        { ref: "point:3", text: "Tag it", done: true },
      ],
    });
  });

  it("clips a long summary to 4000 characters", () => {
    const long = { ...fixture(), meetings: [meeting(7, "Long", "2026-03-02", [], "x".repeat(5000))] };
    const r = tools.runTool("meeting", { id: 7 }, long, now);
    if (!("rows" in r)) throw new Error("no rows");
    expect(String(r.rows[0]?.summary)).toHaveLength(4000);
  });

  it("gives the to-dos of a person by the owner rule: a suggested voice owns nothing", () => {
    expect(tools.runTool("tasks", { person: "Ana Levi" }, data, now)).toMatchObject({
      total: 1,
      rows: [{ ref: "task:1", text: "Write the runbook", person: "Ana Levi", href: "/meetings/1#l4" }],
    });
    expect(tools.runTool("tasks", { person: "Dana Cohen" }, data, now)).toMatchObject({
      total: 1,
      rows: [{ ref: "task:2", person: "Dana Cohen" }],
    });
    // The suggested voice's to-do is done and owned by nobody: it is there when asked for done, with no person.
    expect(tools.runTool("tasks", { done: true }, data, now)).toMatchObject({
      total: 1,
      rows: [{ ref: "task:3", person: "" }],
    });
    // Decisions are not to-dos.
    expect(tools.runTool("tasks", {}, data, now)).toMatchObject({ total: 3 });
  });

  it("finds notes and team words, ignoring case", () => {
    expect(tools.runTool("knowledge", { text: "FREEZE" }, data, now)).toMatchObject({
      total: 1,
      rows: [{ ref: "note:1", href: "/knowledge", label: "release" }],
    });
    expect(tools.runTool("team_words", {}, data, now)).toMatchObject({
      total: 1,
      rows: [{ ref: "word:1", label: "jra → Jira" }],
    });
  });

  it("gives presence for each day, one row per person per day, in name order", () => {
    const r = tools.runTool("presence", { from: "2026-03-02", to: "2026-03-03" }, data, now);
    expect(r).toMatchObject({ total: 4 });
    if (!("rows" in r)) throw new Error("no rows");
    expect(r.rows.map((x) => [x.person, x.day, x.status])).toEqual([
      ["Ana Levi", "2026-03-02", "unmarked"],
      ["Ana Levi", "2026-03-03", "unmarked"],
      ["Dana Cohen", "2026-03-02", "unmarked"],
      ["Dana Cohen", "2026-03-03", "unmarked"],
    ]);
  });

  it("takes the ref of a meetings row as the meeting id, and each meetings row carries its id", () => {
    const first = rowsOf(tools.runTool("meeting", { id: "meeting:1" }, data, now));
    expect(first).toHaveLength(5);
    expect(first[0]).toMatchObject({ ref: "meeting:1", title: "Release sync" });
    expect(tools.runTool("meeting", { id: "2" }, data, now)).toMatchObject({ rows: [{ ref: "meeting:2" }] });
    expect(tools.runTool("meetings", {}, data, now)).toMatchObject({
      rows: [
        { ref: "meeting:1", id: 1 },
        { ref: "meeting:2", id: 2 },
      ],
    });
    expect(tools.runTool("meeting", { id: "meeting:99" }, data, now)).toEqual({
      error: "There is no meeting with id 99.",
    });
  });

  it("gives presence with one status only, when asked for it", () => {
    const span = { from: "2026-03-02", to: "2026-03-05" };
    expect(tools.runTool("presence", { ...span, status: "office" }, data, now)).toMatchObject({
      total: 1,
      rows: [{ person: "Ana Levi", day: "2026-03-04", status: "office" }],
    });
    expect(tools.runTool("presence", { ...span, status: "unmarked" }, data, now)).toMatchObject({ total: 7 });
    expect(tools.runTool("presence", { ...span, status: "holiday" }, data, now)).toEqual({
      error: "status must be one of office, remote, vacation, sick, other, unmarked.",
    });
  });
});

describe("runTool reads tickets, pulls and reviews", () => {
  const data = fixture();
  const keys = (args: Record<string, unknown>) =>
    rowsOf(tools.runTool("tickets", args, data, now))
      .map((x) => String(x.key))
      .sort();

  it("finds a ticket never started as todo, with no dates, and leaves it out when a span is asked", () => {
    expect(keys({ state: "todo" })).toEqual(["ORB-4"]);
    expect(rowsOf(tools.runTool("tickets", { key: "ORB-4" }, data, now))[0]).toMatchObject({
      key: "ORB-4",
      status: "To Do",
      person: "Ana Levi",
      started: null,
      done: null,
    });
    expect(keys({ state: "todo", from: "2026-03-01", to: "2026-03-31" })).toEqual([]);
  });

  it("finds a done ticket with no dates by key, and does not count it as todo", () => {
    const withUndated = fixture();
    withUndated.snapshot.issues.push(issue("ORB-7", "Done", "jira-ana", "2026-03-02T12:00:00Z"));
    const undated = (args: Record<string, unknown>) =>
      rowsOf(tools.runTool("tickets", args, withUndated, now))
        .map((x) => String(x.key))
        .sort();
    expect(rowsOf(tools.runTool("tickets", { key: "ORB-7" }, withUndated, now))).toMatchObject([
      { key: "ORB-7", status: "Done", person: "Ana Levi", started: null, done: null },
    ]);
    expect(undated({ state: "todo" })).toEqual(["ORB-4"]);
    expect(undated({ state: "finished" })).toEqual(["ORB-2", "ORB-3"]);
    expect(undated({ key: "ORB-7", from: "2026-03-01", to: "2026-03-31" })).toEqual([]);
  });

  it("counts in progress as under way now, so a ticket moved back to To Do is out and one sent to review is in", () => {
    expect(keys({ state: "inProgress" })).toEqual(["ORB-1", "ORB-6"]);
  });

  it("places finished work by the day it finished, and other work by the day it started or finished", () => {
    expect(keys({ state: "finished" })).toEqual(["ORB-2", "ORB-3"]);
    expect(keys({ state: "finished", from: "2026-03-02", to: "2026-03-06" })).toEqual(["ORB-2"]);
    expect(keys({ from: "2026-03-02", to: "2026-03-06" })).toEqual(["ORB-1", "ORB-2", "ORB-3", "ORB-5", "ORB-6"]);
  });

  it("places review-only work by the day it went to review", () => {
    expect(keys({ from: "2026-03-04", to: "2026-03-04" })).toEqual(["ORB-2", "ORB-6"]);
    expect(rowsOf(tools.runTool("tickets", { key: "ORB-6" }, data, now))[0]?.started).toBe("2026-03-04");
  });

  it("gives the working days to one decimal, and keeps null", () => {
    for (const r of rowsOf(tools.runTool("tickets", {}, data, now))) {
      for (const field of ["devDays", "cycleDays", "ageDays"]) expect(oneDecimal(r[field])).toBe(true);
    }
    expect(rowsOf(tools.runTool("tickets", { key: "ORB-1" }, data, now))[0]?.ageDays).toEqual(expect.any(Number));
  });

  it("finds the pull requests of a person whatever the case of the login", () => {
    expect(rowsOf(tools.runTool("pulls", { person: "Dana Cohen" }, data, now)).map((x) => x.id)).toEqual(["x/repo#1"]);
    expect(rowsOf(tools.runTool("pulls", { person: "Ana Levi" }, data, now))).toMatchObject([
      { id: "x/repo#2", person: "Ana Levi", author: "ANA-L" },
      { id: "x/repo#3", person: "Ana Levi" },
    ]);
  });

  it("places a finished pull request by the day it merged, so one opened earlier counts in the span", () => {
    const ids = (args: Record<string, unknown>) =>
      rowsOf(tools.runTool("pulls", args, data, now))
        .map((x) => String(x.id))
        .sort();
    expect(ids({ state: "finished", from: "2026-03-02", to: "2026-03-06" })).toEqual(["x/repo#1", "x/repo#2"]);
    expect(ids({ state: "inProgress", from: "2026-03-02", to: "2026-03-06" })).toEqual(["x/repo#3"]);
  });

  it("gives the review figures per person, with response times to one decimal", () => {
    const figures = rowsOf(tools.runTool("review_figures", { from: "2026-03-01", to: "2026-03-10" }, data, now));
    expect(figures.map((x) => x.person)).toEqual(["Ana Levi", "Dana Cohen"]);
    for (const x of figures) {
      expect(oneDecimal(x.responseMedianHours)).toBe(true);
      expect(oneDecimal(x.responseP85Hours)).toBe(true);
    }
  });
});
