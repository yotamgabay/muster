import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MeetingRow } from "@/lib/meetings/store";
import type { MeetingPoint, Member, Snapshot, Voice } from "@/lib/types";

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
const members = [member(1, "Ana Levi"), member(2, "Dana Cohen"), member(3, "Old One", false)];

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
      presence: [],
      holidays: [],
      issues: [],
      transitions: [],
      pulls: [],
      sprints: [],
      settings: {},
    } as unknown as Snapshot,
    activity: [],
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
        { ref: "point:2", href: "/meetings/1", text: "Cut the branch" },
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
});
