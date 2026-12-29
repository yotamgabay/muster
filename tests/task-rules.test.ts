import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isValidElement } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

type Ask = { system: string; text: string; last?: boolean };

const mocks = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("@/lib/meetings/models", async (original) => ({
  ...(await original<typeof import("@/lib/meetings/models")>()),
  asker: () => mocks.ask,
}));

const dir = mkdtempSync(join(tmpdir(), "muster-task-rules-"));
let db: typeof import("@/lib/db");
let meetings: typeof import("@/lib/meetings/store");
let summary: typeof import("@/lib/meetings/summary");
let dates: typeof import("@/lib/meetings/due");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  meetings = await import("@/lib/meetings/store");
  summary = await import("@/lib/meetings/summary");
  dates = await import("@/lib/meetings/due");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** What the model answers for each part. The final summary is answered on its own. */
let part: (a: Ask) => unknown = () => ({});
beforeEach(() => {
  mocks.ask.mockReset();
  mocks.ask.mockImplementation(async (a: Ask) => {
    if (a.system.includes("shared memory")) return { notes: [] };
    if (a.last) return { summary: "We talked.", changes: [] };
    return part(a);
  });
  part = () => reply([]);
});

const DAY = "2026-01-05";
const LINES = ["We ship the build on Thursday.", "Then the review.", "Last one."];
const todo = (text: string, line: number, who = "Speaker 1", due = "") => ({ text, who, due, line });
const reply = (todos: unknown, extra: object = {}) => ({
  notes: "Talk.",
  decisions: [],
  problems: [],
  todos,
  ...extra,
});
/** Asks for parts only, not the final summary or the notes after it. */
const partCalls = () => mocks.ask.mock.calls.filter(([a]) => !a.last && !a.system.includes("shared memory")).length;

/** Writes a meeting of the given lines and summarises it, as the app does. */
async function run(
  texts: string[],
  ats: number[] = texts.map((_, i) => 5 + i * 10),
  people: { memberId: number | null; name: string }[] = [],
) {
  const meetingId = meetings.addMeeting(
    { title: "Retro", day: DAY, kind: "retro" },
    { voices: ["S1"], lines: texts.map((text, i) => ({ voice: 0, at: ats[i] ?? 0, text })), seconds: 100 },
  );
  const lines = meetings.listLines(meetingId).map((l) => ({ ...l, who: "Speaker 1" }));
  await summary.summarise({ meetingId, kind: "retro", model: "litellm:team/chat", lines, fix: false, people }, true);
  return meetingId;
}
const tasks = (id: number) => meetings.listPoints(id).filter((p) => p.kind === "todo");

describe("task rules", () => {
  it("stores no task that cites a line the model was not sent, and sends no meeting date", async () => {
    part = () => reply([todo("Ghost task", 999), todo("Real task", 2)]);
    const id = await run(LINES);
    const stored = tasks(id);
    expect(stored.map((t) => t.text)).toEqual(["Real task"]);
    expect(stored[0]?.line).toBe(2);
    expect(mocks.ask.mock.calls.some(([a]) => `${a.text ?? ""}${a.system ?? ""}`.includes(DAY))).toBe(false);
  });

  it("gives a task no owner and flags it when the meeting does not name who does it", async () => {
    part = () =>
      reply([
        todo("Write the runbook", 1, ""),
        todo("Fix the build", 2, "team"),
        todo("Check the alerts", 2, "Someone Else"),
        todo("Update the docs", 1),
      ]);
    const id = await run(LINES);
    const byText = Object.fromEntries(tasks(id).map((t) => [t.text, t]));
    expect(byText["Write the runbook"]).toMatchObject({ owner: "", memberId: null, voiceId: null, flag: "no_owner" });
    expect(byText["Fix the build"]).toMatchObject({ owner: "", memberId: null, flag: "no_owner" });
    expect(byText["Check the alerts"]).toMatchObject({ owner: "", memberId: null, flag: "no_owner" });
    expect(byText["Update the docs"]).toMatchObject({ flag: null });
  });

  it("sets a due day only for a day said within two lines of the task", async () => {
    const far = ["Send the notes.", "Fine.", "Fine.", "Fine.", "Fine.", "We ship tomorrow."];
    part = () =>
      reply([
        todo("Send the notes", 1, "Speaker 1", "tomorrow"),
        todo("Ship the release", 5, "Speaker 1", "tomorrow"),
        todo("Check the alerts", 5, "Speaker 1", "next week"),
      ]);
    const id = await run(far);
    const dueOf = Object.fromEntries(tasks(id).map((t) => [t.text, t.due]));
    expect(dueOf).toEqual({ "Send the notes": null, "Ship the release": "2026-01-06", "Check the alerts": null });
  });

  it("sets no due day for 'next Thursday' said when the model says 'Thursday', but keeps a plain 'Thursday'", async () => {
    part = () => reply([todo("Ship the build", 1, "Speaker 1", "Thursday")]);
    const id = await run(["We ship next Thursday.", "Fine."]);
    expect(tasks(id)[0]?.due).toBeNull();
    const plain = await run(["We ship Thursday.", "Fine."]);
    expect(tasks(plain)[0]?.due).toBe("2026-01-08");
  });

  it("sets no due day for 'day after tomorrow' said when the model says 'tomorrow', and keeps the model's own phrase", async () => {
    part = () => reply([todo("Test the build", 1, "Speaker 1", "tomorrow")]);
    const id = await run(["We test the day after tomorrow.", "Fine."]);
    expect(tasks(id)[0]?.due).toBeNull();
    part = () => reply([todo("Test the build", 1, "Speaker 1", "day after tomorrow")]);
    const same = await run(["We test the day after tomorrow.", "Fine."]);
    expect(tasks(same)[0]?.due).toBe("2026-01-07");
  });

  it("names a known person only when the meeting says their name, and keeps a full name the model gives", async () => {
    const people = [{ memberId: null, name: "Dana Okafor" }];
    part = () => reply([todo("Check the build", 1, "Dana")]);
    const silent = await run(LINES, undefined, people);
    expect(tasks(silent)[0]).toMatchObject({ owner: "", memberId: null, flag: "no_owner" });

    const said = ["Dana will check the build.", "Then the review.", "Last one."];
    const named = await run(said, undefined, people);
    expect(tasks(named)[0]).toMatchObject({ owner: "Dana Okafor", flag: null });

    part = () => reply([todo("Check the build", 1, "Dana Okafor")]);
    const full = await run(said, undefined, people);
    expect(tasks(full)[0]).toMatchObject({ owner: "Dana Okafor", flag: null });
  });

  it("keeps two alike tasks and flags the later one against the earlier; numbers that differ are not alike", async () => {
    const more = [
      "Update the staging config.",
      "Update staging config.",
      "Ship release 2 notes.",
      "Ship release 3 notes.",
    ];
    part = () =>
      reply([
        todo("Update the staging config", 1),
        todo("Update staging config", 2),
        todo("Ship release 2 notes", 3),
        todo("Ship release 3 notes", 4),
      ]);
    const id = await run(more);
    const [first, second, third, fourth] = tasks(id);
    expect(tasks(id)).toHaveLength(4);
    expect(first).toMatchObject({ text: "Update the staging config", flag: null, duplicateOf: null });
    expect(second).toMatchObject({ text: "Update staging config", flag: "possible_duplicate", duplicateOf: first?.id });
    expect(third).toMatchObject({ flag: null, duplicateOf: null });
    expect(fourth).toMatchObject({ flag: null, duplicateOf: null });
  });

  it("gives topics the start time of their line, and merges a title said twice in a row", async () => {
    part = () =>
      reply([], {
        topics: [
          { title: "Release", line: 1 },
          { title: "Release", line: 2 },
          { title: "Hiring", line: 3 },
          { title: "Ghost", line: 999 },
        ],
      });
    const id = await run(["One.", "Two.", "Three."], [5, 10, 20]);
    expect(meetings.listTopics(id)).toEqual([
      { startSec: 5, title: "Release" },
      { startSec: 20, title: "Hiring" },
    ]);
  });

  it("asks once more when the to-dos are unreadable, then keeps the notes and decisions and says so", async () => {
    part = () => reply("nope", { decisions: [{ text: "Ship it", line: 1 }] });
    const id = await run(LINES);
    expect(partCalls()).toBe(2);
    expect(meetings.getMeeting(id)).toMatchObject({ summary: "We talked.", tasksUnread: 1 });
    expect(
      meetings
        .listPoints(id)
        .filter((p) => p.kind === "decision")
        .map((p) => p.text),
    ).toEqual(["Ship it"]);
    expect(await taskList(id)).toMatchObject({ unread: true, tasks: [] });
  });

  it("keeps the decisions when the to-dos stay unreadable and the retry breaks off", async () => {
    let n = 0;
    part = () => (++n === 1 ? reply("nope", { decisions: [{ text: "Ship it", line: 1 }] }) : "not json");
    const id = await run(LINES);
    expect(partCalls()).toBe(2);
    expect(meetings.getMeeting(id)).toMatchObject({ summary: "We talked.", tasksUnread: 1 });
    expect(
      meetings
        .listPoints(id)
        .filter((p) => p.kind === "decision")
        .map((p) => p.text),
    ).toEqual(["Ship it"]);
  });

  it("keeps the tasks of a second answer that is readable", async () => {
    let n = 0;
    part = () => (++n === 1 ? reply("nope") : reply([todo("Send the notes", 2)]));
    const id = await run(LINES);
    expect(partCalls()).toBe(2);
    expect(tasks(id).map((t) => t.text)).toEqual(["Send the notes"]);
    expect(meetings.getMeeting(id)).toMatchObject({ tasksUnread: 0 });
  });

  it("fails the summary with the task message when no part can be read, and leaves the lines alone", async () => {
    part = () => "not json";
    const id = await run(LINES);
    expect(partCalls()).toBe(2);
    expect(meetings.jobView(id)).toMatchObject({
      state: "failed",
      message: "The tasks could not be read from this meeting. Try another model.",
    });
    expect(meetings.getMeeting(id)?.summary).toBe("");
    expect(meetings.listLines(id).map((l) => l.text)).toEqual(LINES);
  });
});

/** What the meeting page hands its task list. */
async function taskList(id: number): Promise<Record<string, unknown>> {
  const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
  const { Tasks } = await import("@/app/meetings/[id]/review");
  let found: Record<string, unknown> = {};
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (isValidElement<Record<string, unknown>>(node)) {
      if (node.type === Tasks) found = node.props;
      walk(node.props);
    } else if (node && typeof node === "object") Object.values(node).forEach(walk);
  };
  walk(await MeetingPage({ params: Promise.resolve({ id: String(id) }) }));
  return found;
}

describe("resolveDue", () => {
  // 2026-01-05 is a Monday.
  it.each([
    ["tomorrow", "2026-01-06"],
    ["Tomorrow.", "2026-01-06"],
    ["by tomorrow", "2026-01-06"],
    ["day after tomorrow", "2026-01-07"],
    ["today", "2026-01-05"],
    ["end of day", "2026-01-05"],
    ["tonight", "2026-01-05"],
    ["מחר", "2026-01-06"],
    ["עד מחר", "2026-01-06"],
    ["מחרתיים", "2026-01-07"],
    ["היום", "2026-01-05"],
    ["סוף היום", "2026-01-05"],
    ["monday", "2026-01-12"],
    ["friday", "2026-01-09"],
    ["sunday", "2026-01-11"],
    ["יום חמישי", "2026-01-08"],
    ["ליום חמישי", "2026-01-08"],
    ["ראשון", "2026-01-11"],
    ["שבת", "2026-01-10"],
    ["in 3 days", "2026-01-08"],
    ["in a week", "2026-01-12"],
    ["in two weeks", "2026-01-19"],
    ["in 2 weeks", "2026-01-19"],
    ["בעוד שבוע", "2026-01-12"],
    ["בעוד יומיים", "2026-01-07"],
    ["בעוד שבועיים", "2026-01-19"],
    ["בעוד 3 ימים", "2026-01-08"],
    ["2026-02-10", "2026-02-10"],
    ["5 January", "2026-01-05"],
    ["January 4th", "2027-01-04"],
    ["5 בינואר", "2026-01-05"],
  ])("%s", (words, expected) => {
    expect(dates.resolveDue(words, DAY)).toBe(expected);
  });

  it("moves a date that has passed to the next year, and a weekday on the meeting's day is a week on", () => {
    expect(dates.resolveDue("5 January", "2026-12-29")).toBe("2027-01-05");
    expect(dates.resolveDue("January 4th", "2026-01-06")).toBe("2027-01-04");
    expect(dates.resolveDue("tomorrow", "2026-12-31")).toBe("2027-01-01");
    expect(dates.resolveDue("monday", DAY)).toBe("2026-01-12");
  });

  it.each([
    "next week",
    "next Thursday",
    "next friday",
    "end of sprint",
    "soon",
    "5/1",
    "10:00",
    "by",
    "in many days",
    "2026-02-30",
    "constructor",
    "",
  ])("is no day for %j", (words) => {
    expect(dates.resolveDue(words, DAY)).toBeNull();
  });
});
