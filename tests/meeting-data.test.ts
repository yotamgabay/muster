import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-meeting-data-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };
const transcript = {
  voices: ["Speaker 1", "Speaker 2"],
  lines: [
    { voice: 0, at: 0, text: "Ship the build on Friday." },
    { voice: 1, at: 5, text: "Agreed." },
  ],
  seconds: 10,
};

type Written = { kind: "todo" | "question" | "change" | "decision"; text: string; owner?: string };
/** A meeting whose summary and points Troop wrote, as a summary run does. */
function written(points: Written[], summary = "Ship it.", lines = transcript) {
  const id = store.addMeeting(about, lines);
  store.finishJob("live", id, {
    summary,
    missed: 0,
    points: points.map((p) => ({ kind: p.kind, text: p.text, voiceId: null, line: null, owner: p.owner ?? "" })),
  });
  return id;
}
/** The rows as the table holds them, for the states and the links the lists do not show. */
function rows(id: number) {
  return db
    .db("live")
    .prepare("SELECT id, text, state FROM meeting_point WHERE meetingId=? ORDER BY id")
    .all(id)
    .map((r) => ({ ...r }));
}
function addMember(name: string): number {
  return db.saveMember({
    name,
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
}

describe("who a to-do is for", () => {
  it("cannot be checked until someone is named, and an owner's removal sends a checked one back", () => {
    const id = written([{ kind: "todo", text: "Write the runbook" }]);
    const p = store.listPoints(id)[0]!;
    expect(store.setPointState(p.id, "checked")).toBe(false);
    expect(store.listPoints(id)[0]).toMatchObject({ state: "suggested" });

    const ana = addMember("Ana");
    db.db("live").prepare("UPDATE meeting_point SET flag='no_owner' WHERE id=?").run(p.id);
    expect(store.editPoint(p.id, { who: { voiceId: null, memberId: ana, owner: "Ana" } })).toBe(true);
    expect(store.listPoints(id)[0]).toMatchObject({ owner: "Ana", memberId: ana, flag: null });
    expect(store.setPointState(p.id, "checked")).toBe(true);

    expect(store.editPoint(p.id, { who: { voiceId: null, memberId: null, owner: "" } })).toBe(true);
    expect(store.listPoints(id)[0]).toMatchObject({ state: "suggested", owner: "" });
  });

  it("drops the lead's 'not mine' claim when someone else is named", () => {
    const id = written([{ kind: "todo", text: "Review the spec", owner: "Dana" }]);
    const p = store.listPoints(id)[0]!;
    expect(store.claimPoint(p.id, false)).toBe(true);
    expect(store.editPoint(p.id, { who: { voiceId: null, memberId: null, owner: "Noa" } })).toBe(true);
    expect(store.listPoints(id)[0]).toMatchObject({ owner: "Noa", mine: null });
  });

  it("keeps the owner the lead chose when transcribing again, and does not warn about it", () => {
    const id = store.addMeeting(about, transcript);
    const voice = store.listVoices(id)[0]!;
    const ana = addMember("Ana");
    store.finishJob("live", id, {
      summary: "Ship it.",
      missed: 0,
      points: [{ kind: "todo", text: "Ship the build", voiceId: voice.id, line: null, owner: "" }],
    });
    const p = store.listPoints(id)[0]!;
    expect(store.editPoint(p.id, { who: { voiceId: voice.id, memberId: ana, owner: "Ana" } })).toBe(true);
    expect(store.ownerWarning(id)).toBe("");

    store.nameVoice(voice.id, { name: "Bob" });
    store.saveTranscript("live", id, transcript);
    expect(store.listPoints(id)[0]).toMatchObject({ text: "Ship the build", owner: "Ana", memberId: ana });
  });

  it("clears the no-owner flag when a confirmed voice is chosen, and keeps it for an unnamed voice", () => {
    const id = store.addMeeting(about, transcript);
    const [bob, unnamed] = store.listVoices(id);
    store.nameVoice(bob!.id, { name: "Bob" });
    store.finishJob("live", id, {
      summary: "Ship it.",
      missed: 0,
      points: [{ kind: "todo", text: "Ship the build", voiceId: null, line: null, owner: "" }],
    });
    const p = store.listPoints(id)[0]!;
    db.db("live").prepare("UPDATE meeting_point SET flag='no_owner' WHERE id=?").run(p.id);

    expect(store.editPoint(p.id, { who: { voiceId: unnamed!.id, memberId: null, owner: "" } })).toBe(true);
    expect(store.listPoints(id)[0]).toMatchObject({ flag: "no_owner" });
    expect(store.editPoint(p.id, { who: { voiceId: bob!.id, memberId: null, owner: "" } })).toBe(true);
    expect(store.listPoints(id)[0]).toMatchObject({ flag: null });
  });
});

describe("a dismissed task stops counting", () => {
  it("takes its member out of the meeting's people", () => {
    const ana = addMember("Ana");
    const id = store.addMeeting(about, transcript);
    store.finishJob("live", id, {
      summary: "Ship it.",
      missed: 0,
      points: [{ kind: "todo", text: "Write the runbook", voiceId: null, line: null, owner: "" }],
    });
    const p = store.listPoints(id)[0]!;
    expect(store.editPoint(p.id, { who: { voiceId: null, memberId: ana, owner: "Ana" } })).toBe(true);
    const people = () => store.meetingRows().find((m) => m.id === id)?.people;
    expect(people()).toEqual([ana]);
    expect(store.setPointState(p.id, "dismissed")).toBe(true);
    expect(people()).toEqual([]);
  });

  it("stops the owner warning about an edited task on an unnamed voice", () => {
    const id = store.addMeeting(about, transcript);
    const voice = store.listVoices(id)[0]!;
    store.finishJob("live", id, {
      summary: "Ship it.",
      missed: 0,
      points: [{ kind: "todo", text: "Write the runbook", voiceId: voice.id, line: null, owner: "" }],
    });
    const p = store.listPoints(id)[0]!;
    expect(store.editPoint(p.id, { text: "Write the runbook today" })).toBe(true);
    expect(store.ownerWarning(id)).not.toBe("");
    expect(store.setPointState(p.id, "dismissed")).toBe(true);
    expect(store.ownerWarning(id)).toBe("");
  });
});

describe("original words", () => {
  it("keeps what Troop first wrote through two edits, and a point a person made has none", () => {
    const id = written([{ kind: "todo", text: "Ship the build", owner: "Dana" }]);
    const p = store.listPoints(id)[0]!;
    expect(store.editPoint(p.id, { text: "Ship the build Friday", due: "2026-01-09" })).toBe(true);
    expect(store.editPoint(p.id, { text: "Ship the release", due: "2026-01-10" })).toBe(true);
    expect(store.listPoints(id)[0]).toMatchObject({
      text: "Ship the release",
      due: "2026-01-10",
      original: { text: "Ship the build", voiceId: null, memberId: null, owner: "Dana", due: null },
    });

    store.addPoint(id, "todo", "Call Dana");
    const own = store.listPoints(id).find((x) => x.text === "Call Dana")!;
    expect(store.editPoint(own.id, { text: "Call Dana today" })).toBe(true);
    expect(store.listPoints(id).find((x) => x.id === own.id)).toMatchObject({
      text: "Call Dana today",
      auto: false,
      original: null,
    });
  });

  it("saves nothing for an edit that changes nothing, and refuses an edit that is not valid", () => {
    const id = written([
      { kind: "todo", text: "Pick a date", owner: "Dana" },
      { kind: "question", text: "Who owns the audit?" },
    ]);
    const [todo, question] = store.listPoints(id);
    expect(store.editPoint(todo!.id, { text: "Pick a date" })).toBe(true);
    expect(store.editPoint(todo!.id, { due: null })).toBe(true);
    expect(store.listPoints(id)[0]).toMatchObject({ original: null });

    expect(store.editPoint(todo!.id, { text: "   " })).toBe(false);
    expect(store.editPoint(todo!.id, { due: "2026-02-30" })).toBe(false);
    expect(store.editPoint(todo!.id, { who: { voiceId: null, memberId: 999999, owner: "Ghost" } })).toBe(false);
    expect(store.editPoint(question!.id, { due: "2026-01-09" })).toBe(false);
    expect(store.editPoint(question!.id, { who: { voiceId: null, memberId: null, owner: "Noa" } })).toBe(false);
    expect(store.editPoint(999999, { text: "Nothing" })).toBe(false);

    const other = store.listVoices(written([]))[0]!;
    expect(store.editPoint(todo!.id, { who: { voiceId: other.id, memberId: null, owner: "" } })).toBe(false);
    expect(store.listPoints(id)[0]).toMatchObject({ text: "Pick a date", owner: "Dana", original: null });
  });
});

describe("dismissed points", () => {
  it("leave every list and come back when set suggested", () => {
    const id = written([
      { kind: "todo", text: "Book the room", owner: "Dana" },
      { kind: "change", text: "Shorter standup" },
    ]);
    const [todo, change] = store.listPoints(id);
    expect(store.setPointState(todo!.id, "dismissed")).toBe(true);
    expect(store.setPointState(change!.id, "dismissed")).toBe(true);

    expect(store.listPoints(id).map((p) => p.id)).toEqual([]);
    expect(store.listAllPoints().map((p) => p.id)).not.toContain(todo!.id);
    expect(store.openTodos().map((p) => p.id)).not.toContain(todo!.id);
    expect(store.openChanges().map((p) => p.id)).not.toContain(change!.id);
    expect(store.listDismissed(id).map((p) => [p.id, p.state])).toEqual([
      [todo!.id, "dismissed"],
      [change!.id, "dismissed"],
    ]);

    expect(store.setPointState(todo!.id, "suggested")).toBe(true);
    expect(store.listPoints(id).map((p) => p.id)).toEqual([todo!.id]);
    expect(store.openTodos().map((p) => p.id)).toContain(todo!.id);
    expect(store.setPointState(999999, "checked")).toBe(false);
  });

  it("link a possible duplicate to its target, and a deleted target leaves the link empty", () => {
    const id = written([
      { kind: "todo", text: "Tidy the board", owner: "Dana" },
      { kind: "todo", text: "Clean up the board", owner: "Dana" },
    ]);
    const [first, second] = store.listPoints(id);
    db.db("live")
      .prepare("UPDATE meeting_point SET duplicateOf=?, flag='possible_duplicate' WHERE id=?")
      .run(first!.id, second!.id);
    expect(store.listPoints(id)[1]).toMatchObject({ duplicateOf: first!.id, flag: "possible_duplicate" });
    store.deletePoint(first!.id);
    expect(store.listPoints(id)[0]).toMatchObject({ id: second!.id, duplicateOf: null });
  });
});

describe("what the lead did survives a new summary", () => {
  it("keeps checked, edited and dismissed points through finishJob and saveTranscript, with no copies", () => {
    const id = written([
      { kind: "todo", text: "Ship the build", owner: "Dana" },
      { kind: "todo", text: "Write tests", owner: "Dana" },
      { kind: "todo", text: "Pick a date", owner: "Dana" },
    ]);
    const [ship, tests, date] = store.listPoints(id);
    expect(store.setPointState(ship!.id, "checked")).toBe(true);
    expect(store.editPoint(tests!.id, { text: "Write the tests" })).toBe(true);
    expect(store.setPointState(date!.id, "dismissed")).toBe(true);

    const again = [
      { kind: "todo" as const, text: "Ship the build", voiceId: null, line: null, owner: "Dana" },
      { kind: "todo" as const, text: "Write tests", voiceId: null, line: null, owner: "Dana" },
      { kind: "todo" as const, text: "Pick a date", voiceId: null, line: null, owner: "Dana" },
      { kind: "todo" as const, text: "Ask for a review", voiceId: null, line: null, owner: "Dana" },
    ];
    store.finishJob("live", id, { summary: "Ship it again.", missed: 0, points: again });
    expect(rows(id)).toEqual([
      { id: ship!.id, text: "Ship the build", state: "checked" },
      { id: tests!.id, text: "Write the tests", state: "suggested" },
      { id: date!.id, text: "Pick a date", state: "dismissed" },
      { id: expect.any(Number), text: "Ask for a review", state: "suggested" },
    ]);

    store.saveTranscript("live", id, transcript);
    expect(rows(id)).toEqual([
      { id: ship!.id, text: "Ship the build", state: "checked" },
      { id: tests!.id, text: "Write the tests", state: "suggested" },
      { id: date!.id, text: "Pick a date", state: "dismissed" },
    ]);
  });
});

describe("the summary", () => {
  it("is marked as the lead's only when the text really changes, and a new summary clears the mark", () => {
    const id = written([]);
    expect(store.editSummary(id, "Ship it.")).toBe(true);
    expect(Number(store.getMeeting(id)?.summaryEdited)).toBe(0);

    expect(store.editSummary(id, "  Ship it on Friday.  ")).toBe(true);
    expect(store.getMeeting(id)).toMatchObject({ summary: "Ship it on Friday.", summaryEdited: 1 });
    expect(store.editSummary(id, " ")).toBe(false);
    expect(store.editSummary(999999, "Nobody.")).toBe(false);

    store.finishJob("live", id, { summary: "A new one.", missed: 0, points: [] });
    expect(store.getMeeting(id)).toMatchObject({ summary: "A new one.", summaryEdited: 0 });
  });
});

describe("fixed lines", () => {
  it("keep their first words through a second fix and a model correction, and drop them when they match again", () => {
    const id = store.addMeeting(about, transcript);
    expect(store.fixLine(id, 1, "Ship the build on Monday.")).toBe(true);
    expect(store.fixLine(id, 1, "Ship the build on Tuesday.")).toBe(true);
    store.fixLines("live", id, [{ n: 1, text: "Ship it on Wednesday." }]);
    expect(store.listLines(id)[0]).toMatchObject({
      text: "Ship the build on Tuesday.",
      originalText: "Ship the build on Friday.",
    });

    expect(store.fixLine(id, 1, "Ship the build on Friday.")).toBe(true);
    expect(store.listLines(id)[0]).not.toHaveProperty("originalText");
    expect(store.fixLine(id, 9, "No such line.")).toBe(false);
    expect(store.fixLine(id, 1, "   ")).toBe(false);
  });
});

describe("word fix", () => {
  it("sets the originals and the summary's edited mark, and the undo clears them", () => {
    const id = written([{ kind: "todo", text: "Ship the bild", owner: "Dana" }], "The bild ships Friday.", {
      ...transcript,
      lines: [{ voice: 0, at: 0, text: "Ship the bild on Friday." }, transcript.lines[1]!],
    });
    const token = store.fixWordInMeeting(id, "bild", "build");
    expect(token).toBeTruthy();
    expect(store.getMeeting(id)).toMatchObject({ summary: "The build ships Friday.", summaryEdited: 1 });
    expect(store.listPoints(id)[0]).toMatchObject({
      text: "Ship the build",
      original: { text: "Ship the bild", voiceId: null, memberId: null, owner: "Dana", due: null },
    });
    expect(store.listLines(id)[0]).toMatchObject({
      text: "Ship the build on Friday.",
      originalText: "Ship the bild on Friday.",
    });

    expect(store.undoWordFix(id, token!)).toBe(true);
    expect(store.getMeeting(id)).toMatchObject({ summary: "The bild ships Friday.", summaryEdited: 0 });
    expect(store.listPoints(id)[0]).toMatchObject({ text: "Ship the bild", original: null });
    expect(store.listLines(id)[0]).toMatchObject({ text: "Ship the bild on Friday." });
    expect(store.listLines(id)[0]).not.toHaveProperty("originalText");
  });

  it("leaves the lead's own summary and its mark alone when the fix is undone after an edit", () => {
    const id = written([{ kind: "todo", text: "Ship the bild", owner: "Dana" }], "The bild ships Friday.", {
      ...transcript,
      lines: [{ voice: 0, at: 0, text: "Ship the bild on Friday." }, transcript.lines[1]!],
    });
    const token = store.fixWordInMeeting(id, "bild", "build");
    expect(store.editSummary(id, "Our own words.")).toBe(true);
    expect(store.undoWordFix(id, token!)).toBe(true);
    expect(store.getMeeting(id)).toMatchObject({ summary: "Our own words.", summaryEdited: 1 });
  });
});

describe("topics", () => {
  it("are kept in order, skip blank and negative starts, and go with their meeting", () => {
    const id = written([]);
    store.setTopics("live", id, [
      { startSec: 120, title: "Sprint goal" },
      { startSec: 0, title: " Release " },
      { startSec: 60, title: "  " },
      { startSec: -5, title: "Too early" },
      { startSec: Number.NaN, title: "Not a time" },
    ]);
    expect(store.listTopics(id)).toEqual([
      { startSec: 0, title: "Release" },
      { startSec: 120, title: "Sprint goal" },
    ]);

    store.deleteMeeting(id);
    const left = db.db("live").prepare("SELECT COUNT(*) AS n FROM meeting_topic WHERE meetingId=?").get(id);
    expect(Number(left?.n)).toBe(0);
  });
});

describe("persistence", () => {
  it("keeps edits, states, the summary mark and topics after a reopen", async () => {
    const id = written([{ kind: "todo", text: "Ship the build", owner: "Dana" }]);
    const p = store.listPoints(id)[0]!;
    expect(store.editPoint(p.id, { text: "Ship the release", due: "2026-01-12" })).toBe(true);
    expect(store.setPointState(p.id, "checked")).toBe(true);
    expect(store.editSummary(id, "Our own words.")).toBe(true);
    store.setTopics("live", id, [{ startSec: 30, title: "Release" }]);
    const before = {
      points: store.listPoints(id),
      meeting: store.getMeeting(id),
      topics: store.listTopics(id),
    };

    vi.resetModules();
    db = await import("@/lib/db");
    store = await import("@/lib/meetings/store");
    expect({
      points: store.listPoints(id),
      meeting: store.getMeeting(id),
      topics: store.listTopics(id),
    }).toEqual(before);
    expect(store.listPoints(id)[0]).toMatchObject({
      text: "Ship the release",
      due: "2026-01-12",
      state: "checked",
      original: { text: "Ship the build" },
    });
  });
});

describe("an old database for tasks", () => {
  it("gains tasksUnread as 0 and keeps its meetings", async () => {
    const old = mkdtempSync(join(tmpdir(), "muster-old-tasks-"));
    const file = new DatabaseSync(join(old, "muster.db"));
    file.exec(
      "CREATE TABLE meeting (id INTEGER PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', missed INTEGER NOT NULL DEFAULT 0);" +
        "INSERT INTO meeting (id, title, day, kind, summary) VALUES (1, 'Old retro', '2025-12-01', 'retro', 'Kept.');",
    );
    file.close();
    vi.resetModules();
    process.env.MUSTER_DATA_DIR = old;
    const fresh = await import("@/lib/db");
    const handle = fresh.db("live");
    const cols = handle
      .prepare("PRAGMA table_info(meeting)")
      .all()
      .map((c) => c.name);
    expect(cols).toContain("tasksUnread");
    expect({ ...handle.prepare("SELECT title, summary, tasksUnread FROM meeting WHERE id=1").get() }).toEqual({
      title: "Old retro",
      summary: "Kept.",
      tasksUnread: 0,
    });
    handle.close();
    rmSync(old, { recursive: true, force: true });
  });
});
