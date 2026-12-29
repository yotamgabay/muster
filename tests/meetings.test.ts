import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isValidElement } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lanes } from "@/app/meetings/[id]/lanes";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// The meetings page reads the language cookie.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
const power = vi.hoisted(() => ({ onBattery: vi.fn(() => false) }));
vi.mock("@/lib/power", () => power);

type Ask = { system: string; text: string; keep_alive: unknown };
type Reply = string | number | null | Promise<string>;
const dir = mkdtempSync(join(tmpdir(), "muster-meetings-"));
let ollama: Server;
let asked: Ask[] = [];
let reply: (a: Ask, nth: number) => Reply;
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let summaries: typeof import("@/app/meetings/start-summary");
let summary: typeof import("@/lib/meetings/summary");

beforeAll(async () => {
  ollama = createServer(async (req, res) => {
    if (req.url === "/model/info") return res.writeHead(404).end("{}");
    if (req.url === "/v1/models") {
      if (req.headers.authorization !== "Bearer secret-key") return res.writeHead(401).end("{}");
      return res.end(JSON.stringify({ data: [{ id: "team/chat" }, { id: "text-embedding-3" }, { id: "whisper-1" }] }));
    }
    if (req.url === "/api/tags")
      return res.end(
        JSON.stringify({
          models: [{ name: "small:4b" }, { name: "big:cloud" }, { name: "far", remote_host: "https://ollama.com" }],
        }),
      );
    let body = "";
    for await (const c of req) body += c;
    const { messages, keep_alive } = JSON.parse(body);
    const a = { system: messages[0].content, text: messages[1].content, keep_alive };
    asked.push(a);
    const r = await reply(a, asked.length);
    if (typeof r === "number") res.writeHead(r).end("{}");
    else if (r === null) res.end(JSON.stringify({ choices: [{ message: { content: null } }] }));
    else if (req.url === "/v1/chat/completions")
      res.end(JSON.stringify({ choices: [{ message: { content: `Sure!\n\`\`\`json\n${r}\n\`\`\`` } }] }));
    else res.end(JSON.stringify({ message: { content: r } }));
  });
  await new Promise<void>((ok) => ollama.listen(0, "127.0.0.1", ok));
  process.env.MUSTER_OLLAMA_PORT = String((ollama.address() as AddressInfo).port);
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  summaries = await import("@/app/meetings/start-summary");
  summary = await import("@/lib/meetings/summary");
  db.setMode("live");
});
afterAll(() => {
  ollama.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  asked = [];
  reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
});

const PART = JSON.stringify({
  notes: "Reviews are slow.",
  decisions: [{ text: "Rotate reviewers", line: 1 }],
  todos: [
    { text: "Add an alert", who: "Dana", line: 2 },
    { text: "Invented", who: "Nobody", line: 999 },
  ],
  problems: [{ text: "Slow reviews", line: 1 }],
});
const FINAL = JSON.stringify({ summary: "All in all, reviews.", changes: [{ text: "Name a reviewer", line: 1 }] });
/** A part whose one to-do goes to the speaker of line 1, as the request names that speaker. */
const echoLine1 = (a: Ask) =>
  JSON.stringify({
    notes: "Reviews are slow.",
    decisions: [],
    todos: [{ text: "Follow up", who: a.text.match(/^\[1\] ([^:]*):/)?.[1] ?? "", line: 2 }],
    problems: [],
  });

const about = { title: "Retro", day: "2026-01-05", kind: "retro" };
const words = "a".repeat(400);
const long = (n: number) => ({
  voices: ["S1", "S2"],
  lines: Array.from({ length: n }, (_, i) => ({ voice: i % 2, at: i * 10, text: words })),
  seconds: n * 10,
});
async function add(n = 2) {
  const r = await actions.importMeeting(about, long(n));
  const id = r.id!;
  await actions.setVoice(store.listVoices(id)[1]!.id, null, "Dana", "live");
  return id;
}
const settled = (id: number) => vi.waitFor(() => expect(store.jobView(id)?.state).not.toBe("running"), 5000);

describe("adding a meeting", () => {
  it("refuses input that did not come from the form", async () => {
    const ok = long(1);
    for (const [a, t] of [
      [{ ...about, title: " " }, ok],
      [{ ...about, day: "2026-02-30" }, ok],
      [{ ...about, kind: "party" }, ok],
      [about, null],
      [about, { ...ok, lines: [] }],
      [about, { ...ok, lines: [{ voice: 2, at: 0, text: "x" }] }],
      [about, { ...ok, lines: [{ voice: 0, at: "0", text: "x" }] }],
      [about, { ...ok, seconds: Number.NaN }],
    ] as const)
      expect((await actions.importMeeting(a, t)).ok).toBe(false);
    expect(store.listMeetings()).toEqual([]);
  });
  it("names voices, keeps the name when the person is deleted, and finds words", async () => {
    const id = await add();
    const person = db.saveMember({
      name: "Noor",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const [first] = store.listVoices(id);
    await actions.setVoice(first!.id, person, "", "live");
    db.deleteMember(person);
    expect(store.listVoices(id).map((v) => store.voiceName(v, []))).toEqual(["Noor", "Dana"]);
    expect(store.searchLines("aaa")).toHaveLength(2);
    expect(store.searchLines("%")).toEqual([]);
    await actions.removeMeeting(id, "live");
    expect(store.listLines(id)).toEqual([]);
  });
  it("never gives a deleted meeting's number to a new one, and refuses an old page's requests", async () => {
    const old = (await actions.importMeeting(about, long(2))).id!;
    await actions.removeMeeting(old, "live");
    const next = (await actions.importMeeting(about, long(2))).id!;
    expect(next).toBeGreaterThan(old);
    expect((await actions.editMeeting(old, "Stale", "retro", "live")).ok).toBe(false);
    expect((await actions.createPoint(old, "todo", "Stale", null, null, "live")).ok).toBe(false);
    expect((await actions.removeMeeting(old, "live")).ok).toBe(false);
    expect(store.getMeeting(next)).toMatchObject({ title: "Retro", kind: "retro" });
    expect(store.listPoints(next)).toEqual([]);
    await actions.removeMeeting(next, "live");
  });
  it("refuses a request from a page of the other data", async () => {
    db.setMode("demo");
    try {
      const before = store.getMeeting(1)!; // the sample meeting
      const voices = store.listVoices(1);
      const points = store.listPoints(1);
      expect((await actions.editMeeting(1, "Stale", "retro", "live")).ok).toBe(false);
      expect(store.getMeeting(1)).toEqual(before);
      expect((await actions.createPoint(1, "todo", "Stale", null, null, "live")).ok).toBe(false);
      expect((await actions.setVoice(voices[0]!.id, null, "Stale", "live")).ok).toBe(false);
      expect((await actions.tickPoint(points[0]!.id, true, "live")).ok).toBe(false);
      expect((await actions.removePoint(points[0]!.id, "live")).ok).toBe(false);
      expect((await summaries.startSummary(1, "ollama:small:4b", true, "live")).ok).toBe(false);
      expect((await actions.stopSummary(1, "live")).ok).toBe(false);
      expect((await actions.stopTranscript(1, "live")).ok).toBe(false);
      expect((await actions.startTranscript(1, 2, "live")).ok).toBe(false);
      expect((await actions.removeSound(1, "live")).ok).toBe(false);
      expect(store.listVoices(1)).toEqual(voices);
      expect(store.listPoints(1)).toEqual(points);
      expect((await actions.removeMeeting(1, "live")).ok).toBe(false);
      expect(store.getMeeting(1)).not.toBeNull();
    } finally {
      db.setMode("live");
    }
  });
  it("gives a recording a new number after the newest meeting was deleted", async () => {
    const old = (await actions.importMeeting(about, long(2))).id!;
    await actions.removeMeeting(old, "live");
    const made = (await actions.startRecording(about, 2)).id!;
    expect(made).toBeGreaterThan(old);
    await actions.removeMeeting(made, "live");
  });
});

describe("following up", () => {
  it("says what each meeting is waiting for", async () => {
    const next = (id: number) => store.meetingRows().find((m) => m.id === id)?.next;
    const id = await add();
    expect(next(id)).toBe("names");
    await actions.setVoice(store.listVoices(id)[0]!.id, null, "Noor", "live");
    expect(next(id)).toBe("summary");
    store.startJob("live", id, 1, true);
    expect(next(id)).toBe("writing");
    store.finishJob("live", id, { summary: "Done.", missed: 0, points: [] });
    expect(next(id)).toBe("");
    const empty = store.addRecording({ title: "Retro", day: "2026-01-06", kind: "retro" }, 0);
    expect(next(empty)).toBe("transcript");
    store.setRecording("live", empty, { state: "working" });
    expect(next(empty)).toBe("transcribing");
    for (const m of [id, empty]) await actions.removeMeeting(m, "live");
  });
  it("brings back open tasks, newest meeting first, and the changes of the last meeting that had any", async () => {
    const early = await add();
    const late = (await actions.importMeeting({ ...about, day: "2026-02-01" }, long(1))).id!;
    for (const [id, kind, text] of [
      [early, "change", "Old change"],
      [early, "todo", "Old task"],
      [late, "change", "New change"],
      [late, "change", "Done change"],
      [late, "todo", "New task"],
    ] as const)
      await actions.createPoint(id, kind, text, null, null, "live");
    expect(store.openTodos().map((p) => p.text)).toEqual(["New task", "Old task"]);
    await actions.tickPoint(store.openChanges().find((p) => p.text === "Done change")!.id, true, "live");
    expect(store.openChanges().map((p) => p.text)).toEqual(["New change"]);
    await actions.tickPoint(store.openChanges()[0]!.id, true, "live");
    expect(store.openChanges()).toEqual([]);
    for (const m of [early, late]) await actions.removeMeeting(m, "live");
  });
  it("gives a task to one of the meeting's voices, and refuses any other choice", async () => {
    const id = await add();
    const other = await add();
    const [s1, dana] = store.listVoices(id);
    const elsewhere = store.listVoices(other)[1]!.id;
    expect((await actions.createPoint(id, "todo", "With Dana", dana!.id, null, "live")).ok).toBe(true);
    expect((await actions.createPoint(id, "todo", "With S1", s1!.id, null, "live")).ok).toBe(true);
    expect((await actions.createPoint(id, "todo", "Nobody", null, null, "live")).ok).toBe(true);
    expect(store.listPoints(id).map((p) => [p.text, p.voiceId])).toEqual([
      ["With Dana", dana!.id],
      ["With S1", s1!.id],
      ["Nobody", null],
    ]);
    expect(
      store
        .openTodos()
        .filter((p) => p.meetingId === id)
        .map((p) => [p.text, p.who]),
    ).toEqual([
      ["With Dana", "Dana"],
      ["With S1", "S1"],
      ["Nobody", ""],
    ]);
    expect((await actions.createPoint(id, "todo", "Elsewhere", elsewhere, null, "live")).ok).toBe(false);
    expect((await actions.createPoint(id, "todo", "Text", "1", null, "live")).ok).toBe(false);
    expect((await actions.createPoint(id, "decision", "Decided", dana!.id, null, "live")).ok).toBe(true);
    expect(store.listPoints(id).find((p) => p.text === "Decided")?.voiceId).toBeNull();
    expect(store.listPoints(id)).toHaveLength(4);
    for (const m of [id, other]) await actions.removeMeeting(m, "live");
  });
  it("gives a task to an active team member, keeps the name when they leave, and refuses anyone else", async () => {
    const id = await add();
    const member = (name: string, active = true) =>
      db.saveMember({ name, role: "", groupName: "", focus: 100, jiraAccountId: null, githubLogin: null, active });
    const [noor, omer, gone] = [member("Noor"), member("Omer"), member("Yael", false)];
    expect(
      db
        .db()
        .prepare("PRAGMA table_info(meeting_point)")
        .all()
        .map((c) => c.name),
    ).toEqual(expect.arrayContaining(["memberId", "owner"]));
    expect((await actions.createPoint(id, "todo", "For Noor", null, noor, "live")).ok).toBe(true);
    expect((await actions.createPoint(id, "todo", "For Yael", null, gone, "live")).ok).toBe(false);
    expect((await actions.createPoint(id, "todo", "For nobody", null, 999_999, "live")).ok).toBe(false);
    expect((await actions.createPoint(id, "todo", "Not a number", null, "1", "live")).ok).toBe(false);
    expect((await actions.createPoint(id, "decision", "Decided", null, noor, "live")).ok).toBe(true);
    expect(store.listPoints(id).map((p) => [p.text, p.memberId, p.owner])).toEqual([
      ["For Noor", noor, "Noor"],
      ["Decided", null, ""],
    ]);
    const who = (text: string) => store.openTodos().find((p) => p.meetingId === id && p.text === text)?.who;
    expect(who("For Noor")).toBe("Noor");
    db.saveMember({
      id: noor,
      name: "Noor K.",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    expect(who("For Noor")).toBe("Noor K.");
    await actions.createPoint(id, "todo", "For Omer", null, omer, "live");
    db.deleteMember(omer);
    expect(who("For Omer")).toBe("Omer");
    await actions.removeMeeting(id, "live");
    for (const m of [noor, omer, gone]) db.deleteMember(m);
  });
  it("shows a task given to a voice with no label as Unknown voice", async () => {
    const id = (await actions.importMeeting(about, { ...long(2), voices: ["", "S2"] })).id!;
    const [unnamed] = store.listVoices(id);
    expect((await actions.createPoint(id, "todo", "To the unnamed", unnamed!.id, null, "live")).ok).toBe(true);
    expect(store.openTodos().find((p) => p.text === "To the unnamed")?.who).toBe("Unknown voice");
    await actions.removeMeeting(id, "live");
  });
  it("keeps the owner of a hand-written task when the meeting is transcribed again", async () => {
    const id = (await actions.importMeeting(about, long(2))).id!;
    const noor = db.saveMember({
      name: "Noor",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const [first, second] = store.listVoices(id);
    await actions.setVoice(first!.id, noor, "", "live");
    await actions.setVoice(second!.id, null, "Dana", "live");
    await actions.createPoint(id, "todo", "For Noor", first!.id, null, "live");
    await actions.createPoint(id, "todo", "For Dana", second!.id, null, "live");
    store.saveTranscript("live", id, long(2));
    expect(store.listPoints(id).map((p) => [p.text, p.voiceId, p.memberId, p.owner])).toEqual([
      ["For Noor", null, noor, "Noor"],
      ["For Dana", null, null, "Dana"],
    ]);
    expect(
      store
        .openTodos()
        .filter((p) => p.meetingId === id)
        .map((p) => [p.text, p.who]),
    ).toEqual([
      ["For Noor", "Noor"],
      ["For Dana", "Dana"],
    ]);
    await actions.removeMeeting(id, "live");
    db.deleteMember(noor);
  });
  it("refuses a voice id from before the meeting was transcribed again", async () => {
    const id = (await actions.importMeeting(about, long(2))).id!;
    const old = store.listVoices(id)[0]!.id;
    store.saveTranscript("live", id, long(2));
    expect((await actions.setVoice(old, null, "Noor", "live")).ok).toBe(false);
    expect((await actions.createPoint(id, "todo", "Late", old, null, "live")).ok).toBe(false);
    expect(store.listVoices(id).map((v) => v.name)).toEqual(["", ""]);
    expect(store.listPoints(id)).toEqual([]);
    await actions.removeMeeting(id, "live");
  });
  it("refuses a name while the transcript is being written again, and allows it once that has failed", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, long(2));
    const voice = store.listVoices(id)[0]!.id;
    store.setRecording("live", id, { state: "working" });
    expect((await actions.setVoice(voice, null, "Noor", "live")).ok).toBe(false);
    expect(store.listVoices(id).map((v) => v.name)).toEqual(["", ""]);
    store.setRecording("live", id, { state: "failed" });
    expect((await actions.setVoice(voice, null, "Noor", "live")).ok).toBe(true);
    expect(store.listVoices(id)[0]).toMatchObject({ name: "Noor" });
    await actions.removeMeeting(id, "live");
  });
  it("refuses a task for a voice while it is written again, and allows it once that has failed", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, long(2));
    const voice = store.listVoices(id)[0]!.id;
    store.setRecording("live", id, { state: "working" });
    expect((await actions.createPoint(id, "todo", "Late", voice, null, "live")).ok).toBe(false);
    expect(store.listPoints(id).map((p) => p.text)).not.toContain("Late");
    store.setRecording("live", id, { state: "failed" });
    expect((await actions.createPoint(id, "todo", "Late", voice, null, "live")).ok).toBe(true);
    expect(store.listPoints(id).map((p) => p.text)).toContain("Late");
    await actions.removeMeeting(id, "live");
  });
  it("refuses a deleted meeting's voice id after another meeting is added", async () => {
    const first = (await actions.importMeeting(about, long(2))).id!;
    const old = store.listVoices(first)[0]!.id;
    await actions.removeMeeting(first, "live");
    const next = (await actions.importMeeting(about, long(2))).id!;
    expect((await actions.setVoice(old, null, "Noor", "live")).ok).toBe(false);
    expect(store.listVoices(next).map((v) => v.name)).toEqual(["", ""]);
    await actions.removeMeeting(next, "live");
  });
  it("refuses a point id from before the point was replaced", async () => {
    const refuses = async (old: number, id: number, text: string) => {
      expect((await actions.tickPoint(old, true, "live")).ok).toBe(false);
      expect((await actions.removePoint(old, "live")).ok).toBe(false);
      expect(store.listPoints(id)).toEqual([expect.objectContaining({ text, done: false })]);
    };
    const onlyPoint = (id: number) => store.listPoints(id)[0]!.id;
    const automatic = [{ kind: "todo", text: "Add an alert", voiceId: null, line: null }] as const;

    const removed = await add();
    await actions.createPoint(removed, "todo", "Add an alert", null, null, "live");
    const gone = onlyPoint(removed);
    await actions.removePoint(gone, "live");
    await actions.createPoint(removed, "todo", "Name a reviewer", null, null, "live");
    await refuses(gone, removed, "Name a reviewer");

    const twice = await add();
    store.finishJob("live", twice, { summary: "One.", missed: 0, points: [...automatic] });
    const first = onlyPoint(twice);
    store.finishJob("live", twice, {
      summary: "Two.",
      missed: 0,
      points: [{ kind: "todo", text: "Name a reviewer", voiceId: null, line: null }],
    });
    await refuses(first, twice, "Name a reviewer");

    const transcribed = await add();
    store.finishJob("live", transcribed, { summary: "One.", missed: 0, points: [...automatic] });
    const before = onlyPoint(transcribed);
    store.saveTranscript("live", transcribed, long(2));
    await actions.createPoint(transcribed, "todo", "Name a reviewer", null, null, "live");
    await refuses(before, transcribed, "Name a reviewer");

    const deleted = await add();
    await actions.createPoint(deleted, "todo", "Add an alert", null, null, "live");
    const old = onlyPoint(deleted);
    await actions.removeMeeting(deleted, "live");
    const next = await add();
    await actions.createPoint(next, "todo", "Name a reviewer", null, null, "live");
    await refuses(old, next, "Name a reviewer");

    for (const m of [removed, twice, transcribed, next]) await actions.removeMeeting(m, "live");
  });
  it("does not add a ticked or hand-written task again when the summary is written again", async () => {
    const id = await add();
    const automatic = [{ kind: "todo", text: "Add an alert", voiceId: null, line: null }] as const;
    store.finishJob("live", id, { summary: "One.", missed: 0, points: [...automatic] });
    const point = store.listPoints(id)[0]!;
    store.setPointDone(point.id, true);
    store.finishJob("live", id, { summary: "Two.", missed: 0, points: [...automatic] });
    expect(store.listPoints(id)).toEqual([expect.objectContaining({ id: point.id, text: "Add an alert", done: true })]);

    store.addPoint(id, "todo", "Book the room");
    store.finishJob("live", id, {
      summary: "Three.",
      missed: 0,
      points: [{ kind: "todo", text: "Book the room", voiceId: null, line: null }],
    });
    expect(store.listPoints(id).filter((p) => p.text === "Book the room")).toHaveLength(1);
    await actions.removeMeeting(id, "live");
  });
  it("renames a meeting, and finds who said something and when", async () => {
    const id = await add();
    for (const [target, title] of [
      [id, " "],
      [id, "x".repeat(121)],
      [id, 5],
      [999_999, "Retro"],
      ["1", "Retro"],
    ])
      expect((await actions.editMeeting(target, title, "retro", "live")).ok).toBe(false);
    expect((await actions.editMeeting(id, "Retro", "party", "live")).ok).toBe(false);
    expect((await actions.editMeeting(id, " Sprint 28 ", "planning", "live")).ok).toBe(true);
    expect(store.getMeeting(id)).toMatchObject({ title: "Sprint 28", kind: "planning" });
    expect(store.searchLines("aaa").map((h) => [h.title, h.who, h.at])).toEqual([
      ["Sprint 28", "S1", 0],
      ["Sprint 28", "Dana", 10],
    ]);
    await actions.removeMeeting(id, "live");
  });
});

describe("warning before a task's owner is lost", () => {
  const transcript = {
    voices: ["S1", "S2"],
    lines: [
      { voice: 0, at: 0, text: "first" },
      { voice: 1, at: 5, text: "second" },
    ],
    seconds: 10,
  };
  const meeting = () => store.addMeeting({ ...about, kind: "retro" as const }, transcript);
  const voice = (id: number, label: string) => store.listVoices(id).find((v) => v.label === label)!;
  const member = (name: string) => {
    const id = db.saveMember({
      name,
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    return db.listMembers().find((m) => m.id === id)!;
  };

  it("warns about a task added by hand to an unnamed voice, and stops once the voice has a name", () => {
    const id = meeting();
    store.addPoint(id, "todo", "Write docs", voice(id, "S2").id);
    const warn = store.ownerWarning(id);
    expect(warn).toContain("1 task");
    expect(warn).toContain(": S2.");
    expect(warn).toContain("Summary tab");
    store.nameVoice(voice(id, "S2").id, { name: "Noor" });
    expect(store.ownerWarning(id)).toBe("");
    store.deleteMeeting(id);
  });
  it("stops warning once a team member is given the voice", () => {
    const id = meeting();
    const noor = member("Noor");
    store.addPoint(id, "todo", "Write docs", voice(id, "S2").id);
    store.nameVoice(voice(id, "S2").id, { member: noor });
    expect(store.ownerWarning(id)).toBe("");
    store.deleteMeeting(id);
    db.deleteMember(noor.id);
  });
  it("does not warn for a meeting with no tasks, a task with no voice, a task for a team member without a voice, an automatic task or a decision", () => {
    const id = meeting();
    const noor = member("Noor");
    expect(store.ownerWarning(id)).toBe("");
    store.addPoint(id, "todo", "Nobody");
    store.addPoint(id, "todo", "For Noor", null, noor);
    store.addPoint(id, "decision", "Decided", voice(id, "S2").id);
    expect(store.ownerWarning(id)).toBe("");
    store.finishJob("live", id, {
      summary: "Done.",
      missed: 0,
      points: [{ kind: "todo", text: "Automatic", voiceId: voice(id, "S2").id, line: 2 }],
    });
    expect(store.ownerWarning(id)).toBe("");
    store.deleteMeeting(id);
    db.deleteMember(noor.id);
  });
  it("counts two tasks on one unnamed voice once by label, and names both voices when there are two", () => {
    const id = meeting();
    store.addPoint(id, "todo", "One", voice(id, "S2").id);
    store.addPoint(id, "todo", "Two", voice(id, "S2").id);
    const one = store.ownerWarning(id);
    expect(one).toContain("2 tasks");
    expect(one.split("S2")).toHaveLength(2);
    expect(one).toContain("this voice");
    expect(one).toContain("lose their owner");
    store.addPoint(id, "todo", "Three", voice(id, "S1").id);
    const two = store.ownerWarning(id);
    expect(two).toContain("3 tasks");
    expect(two).toContain(": S1 · S2.");
    expect(two).toContain("these voices");
    store.deleteMeeting(id);
  });
  it("still warns about a task that is done", () => {
    const id = meeting();
    store.addPoint(id, "todo", "Done already", voice(id, "S2").id);
    store.setPointDone(store.listPoints(id)[0]!.id, true);
    expect(store.ownerWarning(id)).toContain("1 task");
    store.deleteMeeting(id);
  });
  it("ignores tasks of other meetings", () => {
    const id = meeting();
    const other = meeting();
    store.addPoint(other, "todo", "Elsewhere", voice(other, "S2").id);
    expect(store.ownerWarning(id)).toBe("");
    expect(store.ownerWarning(other)).toContain("1 task");
    store.deleteMeeting(id);
    store.deleteMeeting(other);
  });
  it("matches what transcribing again keeps: the task loses its owner, and the warning is then empty", () => {
    const id = meeting();
    store.addPoint(id, "todo", "Write docs", voice(id, "S2").id);
    expect(store.ownerWarning(id)).not.toBe("");
    store.saveTranscript("live", id, transcript);
    const [task] = store.listPoints(id);
    expect(task).toMatchObject({ text: "Write docs", voiceId: null, owner: "" });
    expect(store.ownerWarning(id)).toBe("");
    store.deleteMeeting(id);
  });
  it("does not give a task to a suggested name, and warns about it until the lead confirms", () => {
    const id = meeting();
    const noor = member("Noor");
    store.addPoint(id, "todo", "Write docs", voice(id, "S2").id);
    db.db("live")
      .prepare("UPDATE voice SET memberId=?, name=?, suggested=1 WHERE id=?")
      .run(noor.id, "Noor", voice(id, "S2").id);
    expect(store.ownerWarning(id)).toContain("1 task");
    store.saveTranscript("live", id, transcript);
    expect(store.listPoints(id)[0]).toMatchObject({ voiceId: null, memberId: null, owner: "" });
    store.addPoint(id, "todo", "Second", voice(id, "S2").id);
    db.db("live")
      .prepare("UPDATE voice SET memberId=?, name=?, suggested=1 WHERE id=?")
      .run(noor.id, "Noor", voice(id, "S2").id);
    expect(store.ownerWarning(id)).toContain("Noor");
    store.confirmVoice(voice(id, "S2").id);
    expect(store.ownerWarning(id)).toBe("");
    store.saveTranscript("live", id, transcript);
    expect(store.listPoints(id)[1]).toMatchObject({ memberId: noor.id, owner: "Noor" });
    store.deleteMeeting(id);
    db.deleteMember(noor.id);
  });
  it("names two suggested namesakes apart in the warning", () => {
    const id = meeting();
    const [first, second] = [member("Dana"), member("Dana")];
    store.addPoint(id, "todo", "One", voice(id, "S1").id);
    store.addPoint(id, "todo", "Two", voice(id, "S2").id);
    db.db("live")
      .prepare("UPDATE voice SET memberId=?, name=?, suggested=1 WHERE id=?")
      .run(first.id, "Dana", voice(id, "S1").id);
    db.db("live")
      .prepare("UPDATE voice SET memberId=?, name=?, suggested=1 WHERE id=?")
      .run(second.id, "Dana", voice(id, "S2").id);
    const warn = store.ownerWarning(id);
    expect(warn).toContain(": Dana (1) · Dana (2).");
    expect(warn).toContain("these voices");
    store.deleteMeeting(id);
    for (const m of [first, second]) db.deleteMember(m.id);
  });
  it("marks a task's suggested name as not checked in the open list, until the lead confirms", () => {
    const id = meeting();
    const noor = member("Noor");
    store.addPoint(id, "todo", "Check names", voice(id, "S2").id);
    db.db("live")
      .prepare("UPDATE voice SET memberId=?, name=?, suggested=1 WHERE id=?")
      .run(noor.id, "Noor", voice(id, "S2").id);
    const who = () => store.openTodos().find((p) => p.meetingId === id && p.text === "Check names")?.who;
    expect(who()).toBe("Noor, not checked");
    store.confirmVoice(voice(id, "S2").id);
    expect(who()).toBe("Noor");
    store.deleteMeeting(id);
    db.deleteMember(noor.id);
  });
});

describe("people of a meeting", () => {
  const transcript = {
    voices: ["S1", "S2", "S3"],
    lines: [
      { voice: 0, at: 0, text: "zqpeople alpha" },
      { voice: 1, at: 5, text: "zqpeople beta" },
      { voice: 2, at: 9, text: "gamma" },
    ],
    seconds: 12,
  };
  const meeting = () => store.addMeeting({ ...about, kind: "retro" as const }, transcript);
  const member = (name: string) => {
    const id = db.saveMember({
      name,
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    return db.listMembers().find((m) => m.id === id)!;
  };
  const voice = (id: number, label: string) => store.listVoices(id).find((v) => v.label === label)!;
  const people = (id: number) => store.meetingRows().find((m) => m.id === id)?.people;
  const suggested = (voiceId: number) => db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voiceId);

  it("counts a confirmed speaker, and not one only suggested", () => {
    const id = meeting();
    const [noor, omer] = [member("Noor"), member("Omer")];
    store.nameVoice(voice(id, "S1").id, { member: noor });
    store.nameVoice(voice(id, "S2").id, { member: omer });
    suggested(voice(id, "S2").id);
    expect(people(id)).toEqual([noor.id]);
    store.deleteMeeting(id);
    for (const m of [noor, omer]) db.deleteMember(m.id);
  });
  it("counts whoever owns a task, done or open, and nobody for decisions, questions or changes", () => {
    const id = meeting();
    const [dana, ruth, yossi] = [member("Dana"), member("Ruth"), member("Yossi")];
    store.addPoint(id, "todo", "Open", null, dana);
    store.addPoint(id, "todo", "Done", null, ruth);
    store.setPointDone(store.listPoints(id).find((p) => p.text === "Done")!.id, true);
    store.addPoint(id, "decision", "Decided", null, yossi);
    store.addPoint(id, "question", "Asked", voice(id, "S3").id);
    store.addPoint(id, "change", "Changed", voice(id, "S3").id);
    expect(people(id)).toEqual([dana.id, ruth.id].sort((a, b) => a - b));
    store.deleteMeeting(id);
    for (const m of [dana, ruth, yossi]) db.deleteMember(m.id);
  });
  it("does not count the member of a task's voice when the task names another member", () => {
    const id = meeting();
    const [noor, ruth] = [member("Noor"), member("Ruth")];
    store.nameVoice(voice(id, "S1").id, { member: noor });
    suggested(voice(id, "S1").id);
    store.addPoint(id, "todo", "For Ruth", voice(id, "S1").id, ruth);
    expect(people(id)).toEqual([ruth.id]);
    store.deleteMeeting(id);
    for (const m of [noor, ruth]) db.deleteMember(m.id);
  });
  it("finds words only in the chosen meetings, and in none for an empty choice", () => {
    const [a, b] = [meeting(), meeting()];
    expect(store.searchLines("zqpeople", 50, [a]).map((h) => h.meetingId)).toEqual([a, a]);
    expect(store.searchLines("zqpeople", 50, [])).toEqual([]);
    expect(
      store
        .searchLines("zqpeople", 50, [a, b])
        .map((h) => h.meetingId)
        .sort(),
    ).toEqual([a, a, b, b]);
    for (const m of [a, b]) store.deleteMeeting(m);
  });
});

describe("two members with one name", () => {
  const transcript = {
    voices: ["S1", "S2", "S3"],
    lines: [
      { voice: 0, at: 0, text: "zqnamesake alpha" },
      { voice: 1, at: 5, text: "zqnamesake beta" },
      { voice: 2, at: 9, text: "gamma" },
    ],
    seconds: 12,
  };
  const meeting = () => store.addMeeting({ ...about, kind: "retro" as const }, transcript);
  const member = (name: string, role = "") => {
    const id = db.saveMember({
      name,
      role,
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    return db.listMembers().find((m) => m.id === id)!;
  };
  const voice = (id: number, label: string) => store.listVoices(id).find((v) => v.label === label)!;
  const labelOf = (id: number, label: string) => store.voiceName(voice(id, label), db.listMembers());

  it("labels each namesake apart, and a member's own voices alike", () => {
    const id = meeting();
    const [first, second] = [member("Dana"), member("Dana")];
    store.nameVoice(voice(id, "S1").id, { member: first });
    store.nameVoice(voice(id, "S2").id, { member: second });
    store.nameVoice(voice(id, "S3").id, { member: first });
    expect(["S1", "S2", "S3"].map((l) => labelOf(id, l))).toEqual(["Dana (1)", "Dana (2)", "Dana (1)"]);
    db.deleteMember(second.id);
    expect(labelOf(id, "S1")).toBe("Dana");
    store.deleteMeeting(id);
    db.deleteMember(first.id);
  });
  it("labels namesakes by their roles when the roles differ", () => {
    const id = meeting();
    const [qa, dev] = [member("Dana", "QA"), member("Dana", "Dev")];
    store.nameVoice(voice(id, "S1").id, { member: qa });
    store.nameVoice(voice(id, "S2").id, { member: dev });
    expect([labelOf(id, "S1"), labelOf(id, "S2")]).toEqual(["Dana (QA)", "Dana (Dev)"]);
    store.deleteMeeting(id);
    for (const m of [qa, dev]) db.deleteMember(m.id);
  });
  it("gives each namesake a lane of their own", () => {
    const id = meeting();
    const [first, second] = [member("Dana"), member("Dana")];
    store.nameVoice(voice(id, "S1").id, { member: first });
    store.nameVoice(voice(id, "S2").id, { member: second });
    const members = db.listMembers();
    const names = new Map(store.listVoices(id).map((v) => [v.id, store.voiceName(v, members)]));
    expect(lanes(store.listLines(id), names, 12).lanes.map((l) => l.name)).toEqual(["Dana (1)", "Dana (2)", "S3"]);
    store.deleteMeeting(id);
    for (const m of [first, second]) db.deleteMember(m.id);
  });
  it("gives a task to the namesake it was said of", async () => {
    const id = (await actions.importMeeting(about, long(2))).id!;
    const [first, second] = [member("Dana"), member("Dana")];
    store.nameVoice(voice(id, "S1").id, { member: first });
    store.nameVoice(voice(id, "S2").id, { member: second });
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : echoLine1(a));
    expect((await summaries.startSummary(id, "ollama:small:4b", true, "live")).ok).toBe(true);
    await settled(id);
    const todos = store.listPoints(id).filter((p) => p.kind === "todo");
    expect(todos.map((t) => [t.text, t.voiceId])).toEqual([["Follow up", voice(id, "S1").id]]);
    await actions.removeMeeting(id, "live");
    for (const m of [first, second]) db.deleteMember(m.id);
  });
  it("tells namesakes apart in search, open to-dos and the people chips", async () => {
    const id = meeting();
    const [first, second] = [member("Dana"), member("Dana")];
    store.nameVoice(voice(id, "S1").id, { member: first });
    store.nameVoice(voice(id, "S2").id, { member: second });
    db.db()
      .prepare("UPDATE voice SET memberId=?, name=?, suggested=1 WHERE id=?")
      .run(first.id, "Dana", voice(id, "S3").id);
    store.addPoint(id, "todo", "Ask for logs", voice(id, "S1").id);
    store.addPoint(id, "todo", "Book the room", null, second);
    store.addPoint(id, "todo", "Check the build", voice(id, "S3").id);
    expect(store.searchLines("zqnamesake").map((h) => h.who)).toEqual(["Dana (1)", "Dana (2)"]);
    expect(
      store
        .openTodos()
        .filter((p) => p.meetingId === id)
        .map((p) => p.who),
    ).toEqual(["Dana (1)", "Dana (2)", "Dana (1), not checked"]);
    const { default: Page } = await import("@/app/meetings/page");
    const { Filters } = await import("@/app/meetings/filters");
    const find = (node: unknown): { members: { name: string }[] } | undefined => {
      if (Array.isArray(node)) return node.map(find).find((hit) => hit !== undefined);
      if (isValidElement<{ members: { name: string }[] }>(node)) {
        return node.type === Filters ? node.props : find(node.props);
      }
      return typeof node === "object" && node !== null ? find(Object.values(node)) : undefined;
    };
    const chips = find(await Page({ searchParams: Promise.resolve({ q: "zqnamesake" }) }));
    expect(chips?.members.map((m) => m.name).sort()).toEqual(["Dana (1)", "Dana (2)"]);
    store.deleteMeeting(id);
    for (const m of [first, second]) db.deleteMember(m.id);
  });
});

describe("the summary", () => {
  it("reads each part, keeps only sources the model could see, and frees the memory at the end", async () => {
    const id = await add(40);
    expect((await summaries.startSummary(id, "ollama:small:4b", true, "live")).ok).toBe(true);
    await settled(id);
    expect(store.jobView(id)).toBeNull();
    expect(store.getMeeting(id)).toMatchObject({ summary: "All in all, reviews.", missed: 0 });
    expect(asked.length).toBe(summary.split(store.listLines(id).map((l) => ({ ...l, who: "S1" }))).length + 1);
    expect(asked.at(-1)?.keep_alive).toBe(0);
    const points = store.listPoints(id);
    // The same decision from several parts is listed once.
    expect(points.filter((p) => p.kind === "decision")).toHaveLength(1);
    const todos = points.filter((p) => p.kind === "todo");
    const dana = store.listVoices(id)[1]!.id;
    expect(todos.map((t) => [t.text, t.voiceId, t.line])).toEqual([["Add an alert", dana, 2]]);
  });
  it("keeps every part's problem in the final request of a long local meeting", async () => {
    const id = await add(80);
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return FINAL;
      const n = a.text.match(/^\[(\d+)\]/)?.[1];
      return JSON.stringify({
        notes: "n".repeat(2000),
        decisions: [],
        todos: [],
        problems: [{ text: `Problem ${n} `.padEnd(300, "x"), line: Number(n) }],
      });
    };
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    const starts = asked.filter((a) => !a.text.startsWith("Notes:")).map((a) => a.text.match(/^\[(\d+)\]/)?.[1]);
    expect(starts).toHaveLength(5);
    const final = asked.find((a) => a.text.startsWith("Notes:"))?.text ?? "";
    for (const n of starts) expect(final).toContain(`Problem ${n} `);
    expect(final.length).toBeLessThanOrEqual(7000);
    expect(asked.some((a) => a.text.startsWith("Problems:"))).toBe(false);
  });
  it("shortens problems in a second round, whole, when a long local meeting has too many for the final request", async () => {
    const id = await add(480);
    const problem = (n: string, k: number) => `${`Problem ${n}-${k} `.padEnd(115, "x")} END`;
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return FINAL;
      if (a.text.startsWith("Problems:")) {
        const first = a.text.match(/^\[(\d+)\]/m)?.[1];
        return JSON.stringify({
          problems: Array.from({ length: 6 }, (_, i) => ({
            text: `Group from [${first}] has point ${i + 1} to settle.`,
            line: Number(first),
          })),
        });
      }
      const n = a.text.match(/^\[(\d+)\]/)?.[1] ?? "0";
      return JSON.stringify({
        notes: "Reviews are slow.",
        decisions: [],
        todos: [],
        problems: Array.from({ length: 6 }, (_, k) => ({ text: problem(n, k), line: Number(n) })),
      });
    };
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    const second = asked.filter((a) => a.text.startsWith("Problems:"));
    const parts = asked.filter((a) => a.text.startsWith("[")).length;
    expect(parts).toBeGreaterThanOrEqual(25);
    expect(second.length).toBeGreaterThan(1);
    expect(asked.length).toBe(parts + second.length + 1);
    for (const a of second) expect(a.text.length).toBeLessThanOrEqual(7000);
    expect(asked.filter((a) => a.keep_alive === 0)).toEqual([asked.at(-1)]);
    const final = asked.at(-1)?.text ?? "";
    expect(final.startsWith("Notes:")).toBe(true);
    const lines = final.split("\n").filter((l) => /^\[\d+\] /.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).toMatch(/^\[\d+\] Group from \[\d+\] has point \d to settle\.$/);
    for (const a of second) {
      const first = a.text.match(/^\[(\d+)\]/m)?.[1];
      expect(final).toContain(`Group from [${first}] has point 1 to settle.`);
    }
    expect(final.length).toBeLessThanOrEqual(7000);
  });
  it("asks a group again when its answer is unreadable, then keeps its whole original problems", async () => {
    const id = await add(480);
    const problem = (n: string, k: number) => `${`Problem ${n}-${k} `.padEnd(115, "x")} END`;
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return FINAL;
      if (a.text.startsWith("Problems:")) return '{"problems": [cut';
      const n = a.text.match(/^\[(\d+)\]/)?.[1] ?? "0";
      return JSON.stringify({
        notes: "Reviews are slow.",
        decisions: [],
        todos: [],
        problems: Array.from({ length: 6 }, (_, k) => ({ text: problem(n, k), line: Number(n) })),
      });
    };
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    const counts = new Map<string, number>();
    for (const a of asked.filter((a) => a.text.startsWith("Problems:")))
      counts.set(a.text, (counts.get(a.text) ?? 0) + 1);
    expect(counts.size).toBeGreaterThan(1);
    for (const c of counts.values()) expect(c).toBe(2);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
    const final = asked.at(-1)?.text ?? "";
    const problems = final
      .slice(final.indexOf("\nProblems:\n") + 1)
      .split("\n")
      .slice(1);
    expect(problems.length).toBeGreaterThan(0);
    for (const l of problems) expect(l.endsWith(" END")).toBe(true);
    expect(final.length).toBeLessThanOrEqual(7000);
  });
  it("shortens a long meeting with other teams' questions in whole sentences", async () => {
    const id = (await actions.importMeeting({ ...about, kind: "outside" }, long(80))).id!;
    const question = (n: string, k: number) => `${`Question ${n}-${k} `.padEnd(295, "x")} END`;
    reply = (a) => {
      if (a.text.startsWith("Notes:")) {
        const questions = a.text.split("\n").flatMap((l) => {
          const m = l.match(/^\[(\d+)\] (.*)$/);
          return m ? [{ text: m[2], line: Number(m[1]) }] : [];
        });
        return JSON.stringify({ summary: "Product wants May.", questions: questions.slice(0, 5) });
      }
      if (a.text.startsWith("Questions:")) {
        const first = a.text.match(/^\[(\d+)\]/m)?.[1];
        return JSON.stringify({
          questions: [0, 1].map((i) => ({
            text: `Question from [${first}] is still open, number ${i}.`,
            line: Number(first),
          })),
        });
      }
      const n = a.text.match(/^\[(\d+)\]/)?.[1] ?? "0";
      return JSON.stringify({
        notes: "Dates.",
        decisions: [],
        todos: [],
        questions: Array.from({ length: 6 }, (_, k) => ({ text: question(n, k), line: Number(n) })),
      });
    };
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(asked.filter((a) => a.text.startsWith("Questions:")).length).toBeGreaterThan(0);
    expect(asked.at(-1)?.text).toContain("Questions:");
    const questions = store.listPoints(id).filter((p) => p.kind === "question");
    expect(questions.length).toBeGreaterThan(0);
    for (const q of questions) expect(q.text).toMatch(/is still open, number \d\.$/);
    expect(asked.at(-1)?.text.length).toBeLessThanOrEqual(7000);
    await actions.removeMeeting(id, "live");
  });
  it("replaces its own points only: ticked and added ones stay", async () => {
    const id = await add();
    await actions.createPoint(id, "todo", "Mine", null, null, "live");
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    await actions.tickPoint(store.listPoints(id).find((p) => p.text === "Add an alert")!.id, true, "live");
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : JSON.stringify({ notes: "Nothing." }));
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    const todos = store.listPoints(id).filter((p) => p.kind === "todo");
    expect(todos.map((t) => t.text).sort()).toEqual(["Add an alert", "Mine"]);
    expect(store.openTodos().some((t) => t.meetingId === id && t.text === "Mine")).toBe(true);
  });
  it("tries an unreadable part again, then goes on without it and says so", async () => {
    const id = await add(40);
    const bad = "[1] ";
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : a.text.startsWith(bad) ? '{"notes": "cut o' : PART);
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(asked.filter((a) => a.text.startsWith(bad))).toHaveLength(2);
    expect(store.getMeeting(id)?.missed).toBe(1);
  });
  it("a LiteLLM reply with no text is tried again, then skipped and counted, and the summary still finishes", async () => {
    db.setSecret("llmKey", "secret-key");
    db.saveSettings({ llmUrl: server() });
    // A remote model reads 24,000 characters a part, so 80 lines make two parts: one bad, one good.
    const id = await add(80);
    const bad = "[1] ";
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : a.text.startsWith(bad) ? null : PART);
    await summaries.startSummary(id, "litellm:team/chat", true, "live");
    await settled(id);
    expect(asked.filter((a) => a.text.startsWith(bad))).toHaveLength(2);
    expect(store.jobView(id)?.state).not.toBe("failed");
    expect(store.getMeeting(id)?.missed).toBe(1);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
  });
  it("keeps finished parts after a failure and goes on from there", async () => {
    const id = await add(40);
    reply = (_, nth) => (nth === 2 ? 500 : PART);
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed", done: 1 });
    expect(store.getMeeting(id)?.summary).toBe("");
    asked = [];
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    await summaries.startSummary(id, "ollama:small:4b", false, "live");
    await settled(id);
    expect(asked.some((a) => a.text.startsWith("[1] "))).toBe(false);
    expect(store.getMeeting(id)?.summary).not.toBe("");
  });
  it("lists no changes when the final answer cannot be read", async () => {
    const id = await add();
    reply = (a) => (a.text.startsWith("Notes:") ? '{"summary": cut' : PART);
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(asked.filter((a) => a.text.startsWith("Notes:"))).toHaveLength(2);
    expect(store.jobView(id)).toBeNull();
    expect(store.getMeeting(id)?.summary).toBe("Reviews are slow.");
    const points = store.listPoints(id);
    expect(points.filter((p) => p.kind === "change")).toEqual([]);
    expect(points.filter((p) => p.kind === "decision").length).toBeGreaterThan(0);
    expect(points.filter((p) => p.kind === "todo").length).toBeGreaterThan(0);
    expect(store.getMeeting(id)?.unwritten).toBe("change");
    // A readable answer writes the list again, and the mark goes.
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(store.getMeeting(id)?.unwritten).toBe("");
  });
  it("lists no open questions when the final answer cannot be read", async () => {
    const id = (await actions.importMeeting({ ...about, kind: "outside" }, long(2))).id!;
    reply = (a) =>
      a.text.startsWith("Notes:")
        ? '{"summary": cut'
        : JSON.stringify({
            notes: "Dates.",
            decisions: [],
            todos: [],
            questions: [{ text: "Who tests it?", line: 1 }],
          });
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(asked.filter((a) => a.text.startsWith("Notes:"))).toHaveLength(2);
    expect(store.listPoints(id).filter((p) => p.kind === "question")).toEqual([]);
    expect(store.getMeeting(id)?.unwritten).toBe("question");
    await actions.removeMeeting(id, "live");
  });
  it("Go on gives a task to the right voice after a member is renamed", async () => {
    const id = await add();
    const noor = db.saveMember({
      name: "Noor",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const voice = store.listVoices(id)[0]!;
    await actions.setVoice(voice.id, noor, "", "live");
    let failFinal = true;
    reply = (a) => (a.text.startsWith("Notes:") ? (failFinal ? 500 : FINAL) : echoLine1(a));
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed" });
    db.saveMember({
      id: noor,
      name: "Noor K.",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    failFinal = false;
    await summaries.startSummary(id, "ollama:small:4b", false, "live");
    await settled(id);
    const todo = store.listPoints(id).find((p) => p.kind === "todo" && p.text === "Follow up");
    expect(todo?.voiceId).toBe(voice.id);
  });
  it("Go on gives a task to the right voice when a voice was named while the summary ran", async () => {
    const id = (await actions.importMeeting(about, long(2))).id!;
    const voice = store.listVoices(id)[0]!;
    let release = () => {};
    const gate = new Promise<void>((ok) => (release = ok));
    let failFinal = true;
    reply = (a) => (a.text.startsWith("Notes:") ? (failFinal ? 500 : FINAL) : gate.then(() => echoLine1(a)));
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0));
    store.nameVoice(voice.id, { name: "Dana" });
    release();
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed" });
    failFinal = false;
    await summaries.startSummary(id, "ollama:small:4b", false, "live");
    await settled(id);
    const todo = store.listPoints(id).find((p) => p.kind === "todo" && p.text === "Follow up");
    expect(todo?.voiceId).toBe(voice.id);
  });
  it("naming a voice while the summary runs does not lower its progress", async () => {
    const id = await add(40);
    let release = () => {};
    const gate = new Promise<void>((ok) => (release = ok));
    reply = (a, nth) => (a.text.startsWith("Notes:") ? FINAL : nth === 1 ? PART : gate.then(() => PART));
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await vi.waitFor(() => expect(asked.length).toBe(2));
    expect(store.jobView(id)?.done).toBe(1);
    store.nameVoice(store.listVoices(id)[0]!.id, { name: "Dana" });
    expect(store.jobView(id)).toMatchObject({ state: "running", done: 1 });
    release();
    await settled(id);
  });
  it("runs one at a time and stops when asked", async () => {
    const [a, b] = [await add(), await add()];
    let answer = (_: string) => {};
    reply = () => new Promise<string>((ok) => (answer = ok));
    await summaries.startSummary(a, "ollama:small:4b", true, "live");
    expect((await summaries.startSummary(b, "ollama:small:4b", true, "live")).ok).toBe(false);
    await actions.stopSummary(a, "live");
    expect(store.jobView(a)).toMatchObject({ state: "failed", message: "Stopped." });
    await new Promise((r) => setTimeout(r, 2300));
    answer(PART);
    expect(store.getMeeting(a)?.summary).toBe("");
    expect(store.runningJob()).toBeNull();
  });
  it("writes nothing from a stopped summary, even when a new one has started", async () => {
    const [a, b] = [await add(), await add()];
    const held: ((s: string) => void)[] = [];
    reply = (x) => (x.text.startsWith("Notes:") ? new Promise<string>((ok) => held.push(ok)) : PART);
    await summaries.startSummary(a, "ollama:small:4b", true, "live");
    await vi.waitFor(() => expect(held).toHaveLength(1));
    await actions.stopSummary(a, "live");
    held[0]!(FINAL);
    await new Promise((r) => setTimeout(r, 100));
    expect(store.getMeeting(a)?.summary).toBe("");
    expect(store.jobView(a)).toMatchObject({ state: "failed", message: "Stopped." });

    await summaries.startSummary(b, "ollama:small:4b", true, "live");
    await vi.waitFor(() => expect(held).toHaveLength(2));
    await actions.stopSummary(b, "live");
    expect((await summaries.startSummary(b, "ollama:small:4b", true, "live")).ok).toBe(true);
    await vi.waitFor(() => expect(held).toHaveLength(3));
    held[1]!(FINAL);
    await new Promise((r) => setTimeout(r, 100));
    expect(store.getMeeting(b)?.summary).toBe("");
    expect(store.jobView(b)).toMatchObject({ state: "running" });
    held[2]!(FINAL);
    await settled(b);
    expect(store.getMeeting(b)?.summary).toBe("All in all, reviews.");
  });
  it("refuses a kind change while its summary runs, and still takes a name-only save", async () => {
    const id = await add();
    let release = () => {};
    const gate = new Promise<void>((ok) => (release = ok));
    reply = async (x) => {
      await gate;
      return x.text.startsWith("Notes:") ? FINAL : PART;
    };
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(await actions.editMeeting(id, "New name", "outside", "live")).toMatchObject({ ok: false });
    expect(store.getMeeting(id)).toMatchObject({ title: "Retro", kind: "retro" });
    expect(store.jobView(id)).toMatchObject({ state: "running" });
    expect(await actions.editMeeting(id, "New name", "retro", "live")).toMatchObject({ ok: true });
    expect(store.getMeeting(id)).toMatchObject({ title: "New name", kind: "retro" });
    release();
    await settled(id);
    expect(await actions.editMeeting(id, "New name", "outside", "live")).toMatchObject({ ok: true });
    expect(store.getMeeting(id)).toMatchObject({ kind: "outside" });
  });
  it("never offers a model that runs in the cloud", async () => {
    const { localModels } = await import("@/lib/meetings/ollama");
    expect(await localModels()).toEqual(["small:4b"]);
    const id = await add();
    expect((await summaries.startSummary(id, "ollama:big:cloud", true, "live")).ok).toBe(false);
  });
  it("is refused while the transcript is being written again, and allowed once that has failed", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, long(2));
    store.setRecording("live", id, { state: "working" });
    expect((await summaries.startSummary(id, "ollama:small:4b", true, "live")).ok).toBe(false);
    expect(store.jobView(id)).toBeNull();
    store.setRecording("live", id, { state: "failed" });
    expect((await summaries.startSummary(id, "ollama:small:4b", true, "live")).ok).toBe(true);
    await settled(id);
    store.deleteMeeting(id);
  });
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const server = () => `http://127.0.0.1:${process.env.MUSTER_OLLAMA_PORT}`;

describe("a meeting with other teams", () => {
  it("asks for agreements and open questions, and never for what the team should change", async () => {
    const id = (await actions.importMeeting({ ...about, kind: "outside" }, long(2))).id!;
    reply = (a) =>
      a.text.startsWith("Notes:")
        ? JSON.stringify({
            summary: "Product wants May.",
            questions: [{ text: "Who tests it?", line: 2 }],
            changes: [{ text: "No", line: 2 }],
          })
        : JSON.stringify({
            notes: "Dates.",
            decisions: [],
            todos: [],
            questions: [{ text: "Who tests it?", line: 2 }],
          });
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(store.listPoints(id).map((p) => [p.kind, p.text, p.line])).toEqual([["question", "Who tests it?", 2]]);
    expect(asked.at(-1)?.text).toContain("Questions:");
    expect(asked.some((a) => a.system.includes("the team should change"))).toBe(false);
    expect(store.openQuestions()).toMatchObject([{ text: "Who tests it?", meetingKind: "outside" }]);
    expect(store.openChanges().some((p) => p.meetingId === id)).toBe(false);
    await actions.removeMeeting(id, "live");
  });
  it("forgets half-finished notes when the kind changes, and keeps them when only the name does", async () => {
    const id = await add();
    store.savePart("live", id, 1, "{}");
    await actions.editMeeting(id, "New name", "retro", "live");
    expect(store.savedParts("live", id).size).toBe(1);
    await actions.editMeeting(id, "New name", "outside", "live");
    expect(store.savedParts("live", id).size).toBe(0);
    await actions.removeMeeting(id, "live");
  });
});

describe("LiteLLM", () => {
  it("saves the server, checks the key, and never sends that key elsewhere", async () => {
    const { saveLlm } = await import("@/app/settings/actions");
    const { checkLlm } = await import("@/app/settings/check");
    const bad = await saveLlm(form({ url: "ftp://x", token: "" }));
    expect(bad.ok).toBe(false);
    expect(bad.saved).toBeUndefined();
    const wrong = await saveLlm(form({ url: server(), token: "wrong-key" }));
    expect(wrong).toEqual({ ok: true, saved: true, message: "Saved." });
    expect((await checkLlm()).message).toContain("rejected the key");
    expect(await saveLlm(form({ url: `${server()}/v1/`, token: "secret-key" }))).toEqual({
      ok: true,
      saved: true,
      message: "Saved.",
    });
    expect(await checkLlm()).toEqual({
      ok: true,
      saved: true,
      message: "Connected. 1 model to choose from.",
    });
    const refused = await saveLlm(form({ url: "https://other.example.com", token: "" }));
    expect(refused.ok).toBe(false);
    expect(refused.saved).toBeUndefined();
    expect(db.getSettings().llmUrl).toBe(server());
  });
  it("gives up on a server that does not answer after one try", async () => {
    const { checkLlm } = await import("@/app/settings/check");
    const never = vi.fn(() => Promise.reject(new DOMException("timeout", "TimeoutError")));
    vi.stubGlobal("fetch", never);
    try {
      expect(await checkLlm()).toMatchObject({
        ok: false,
        saved: true,
        message: expect.stringContaining("Could not reach LiteLLM"),
      });
      expect(never).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("does not send a summary request again after LiteLLM timed out", async () => {
    const { askLite } = await import("@/lib/meetings/litellm");
    const never = vi.fn(() => Promise.reject(new DOMException("timeout", "TimeoutError")));
    vi.stubGlobal("fetch", never);
    try {
      await expect(
        askLite({ url: "https://llm.example.com", key: "" }, { model: "m", system: "", text: "", schema: {} }),
      ).rejects.toThrow("The model took too long to answer.");
      expect(never).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("corrects English words in what Muster heard, once, and summarises the corrected text", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    const heard = ["פתחתי פול ריקווסט אתמול", "בסדר גמור"];
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: heard.map((text, i) => ({ voice: i, at: i * 5, text })),
      seconds: 10,
    });
    const good = "פתחתי pull request אתמול";
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return FINAL;
      if (!a.system.startsWith("You correct")) return PART;
      return JSON.stringify({
        lines: [
          { line: 1, text: good },
          { line: 2, text: "Something else entirely that nobody in this room has ever said out loud" },
          { line: 77, text: "x" },
        ],
      });
    };
    expect(await summaries.startSummary(id, "litellm:team/chat", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(store.listLines(id).map((l) => l.text)).toEqual([good, heard[1]]);
    expect(asked[1]?.text).toContain("pull request");
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
    asked = [];
    await summaries.startSummary(id, "litellm:team/chat", true, "live");
    await settled(id);
    expect(asked.some((a) => a.system.startsWith("You correct"))).toBe(false);
  });
  it("does not take the model's words over a line the lead fixed", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: ["פתחתי פול ריקווסט אתמול", "בסדר גמור"].map((text, i) => ({ voice: i, at: i * 5, text })),
      seconds: 10,
    });
    expect(store.fixLine(id, 1, "פתחתי pull request היום")).toBe(true);
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return FINAL;
      if (!a.system.startsWith("You correct")) return PART;
      return JSON.stringify({ lines: [{ line: 1, text: "פתחתי pull request אתמול" }] });
    };
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(store.listLines(id)[0]).toMatchObject({ text: "פתחתי pull request היום" });
    expect(asked.some((a) => a.text.includes("פתחתי pull request היום"))).toBe(true);
    expect(asked.some((a) => a.text.includes("פתחתי pull request אתמול"))).toBe(false);
  });
  it("asks for a word correction again when its answer could not be read", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: ["פתחתי פול ריקווסט אתמול", "עושים סטייג'ינג היום"].map((text, i) => ({ voice: i, at: i * 5, text })),
      seconds: 10,
    });
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return FINAL;
      if (a.system.startsWith("You correct")) return "I cannot help with that.";
      return PART;
    };
    expect(await summaries.startSummary(id, "litellm:team/chat", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(asked.filter((a) => a.system.startsWith("You correct"))).toHaveLength(2);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
    expect(store.getRecording(id)?.stage).not.toBe(summary.CORRECTED);
    asked = [];
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return FINAL;
      if (!a.system.startsWith("You correct")) return PART;
      return JSON.stringify({
        lines: [
          { line: 1, text: "פתחתי pull request אתמול" },
          { line: 2, text: "עושים staging היום" },
        ],
      });
    };
    expect(await summaries.startSummary(id, "litellm:team/chat", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    const sent = asked.filter((a) => a.system.startsWith("You correct")).map((a) => a.text);
    expect(sent.some((t) => t.includes("[1]") && t.includes("[2]"))).toBe(true);
    expect(store.listLines(id).map((l) => l.text)).toEqual(["פתחתי pull request אתמול", "עושים staging היום"]);
    expect(store.getRecording(id)?.stage).toBe(summary.CORRECTED);
  });
  it("keeps the word corrections when the kind changes, so they are not sent again", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: ["פתחתי פול ריקווסט אתמול", "בסדר גמור"].map((text, i) => ({ voice: i, at: i * 5, text })),
      seconds: 10,
    });
    store.savePart("live", id, 1_000_001, JSON.stringify({ to: 2, value: null }));
    store.savePart("live", id, 1, "{}");
    await actions.editMeeting(id, "R", "outside", "live");
    expect([...store.savedParts("live", id).keys()]).toEqual([1_000_001]);
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", false, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
    expect(asked.some((a) => a.system.startsWith("You correct"))).toBe(false);
  });
  it("Go on never resends a corrected line when lengths have changed", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [1000, 1000, 2500, 2500].map((n, i) => ({ voice: i % 2, at: i * 5, text: "a".repeat(n) })),
      seconds: 10,
    });
    store.savePart("live", id, 1_000_001, JSON.stringify({ to: 2, value: null }));
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", false, "live")).toMatchObject({ ok: true });
    await settled(id);
    const sent = asked
      .filter((a) => a.system.startsWith("You correct"))
      .map((a) => a.text)
      .join("\n");
    expect(sent).toContain("[3]");
    expect(sent).toContain("[4]");
    expect(sent).not.toContain("[1]");
    expect(sent).not.toContain("[2]");
  });
  it("a local summary that finishes keeps the corrections it did not use, so LiteLLM asks only for the rest", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [1000, 1000, 2500, 2500].map((n, i) => ({ voice: i % 2, at: i * 5, text: "a".repeat(n) })),
      seconds: 10,
    });
    store.savePart("live", id, 1_000_001, JSON.stringify({ to: 2, value: null }));
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    expect(await summaries.startSummary(id, "ollama:small:4b", false, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect([...store.savedParts("live", id).keys()]).toEqual([1_000_001]);
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    const sent = asked
      .filter((a) => a.system.startsWith("You correct"))
      .map((a) => a.text)
      .join("\n");
    expect(sent).toContain("[3]");
    expect(sent).toContain("[4]");
    expect(sent).not.toContain("[1]");
    expect(sent).not.toContain("[2]");
  });
  it("Start over with a local model keeps the corrections, so LiteLLM asks only for the rest", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [1000, 1000, 2500, 2500].map((n, i) => ({ voice: i % 2, at: i * 5, text: "a".repeat(n) })),
      seconds: 10,
    });
    store.savePart("live", id, 1_000_001, JSON.stringify({ to: 2, value: null }));
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    expect(await summaries.startSummary(id, "ollama:small:4b", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect([...store.savedParts("live", id).keys()]).toEqual([1_000_001]);
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    const sent = asked
      .filter((a) => a.system.startsWith("You correct"))
      .map((a) => a.text)
      .join("\n");
    expect(sent).toContain("[3]");
    expect(sent).toContain("[4]");
    expect(sent).not.toContain("[1]");
    expect(sent).not.toContain("[2]");
  });
  it("a fresh run after the corrections are complete drops the old correction rows, so the progress starts at zero", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [1000, 1000, 2500, 2500].map((n, i) => ({ voice: i % 2, at: i * 5, text: "a".repeat(n) })),
      seconds: 10,
    });
    store.savePart("live", id, 1_000_001, JSON.stringify({ to: 4, value: null }));
    store.setRecording("live", id, { stage: summary.CORRECTED });
    reply = () => 500;
    expect(await summaries.startSummary(id, "litellm:team/chat", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed", done: 0, total: 1 });
  });
  it("Go on asks no correction when a saved one covers every line, and still marks the recording corrected", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [1000, 1000, 2500, 2500].map((n, i) => ({ voice: i % 2, at: i * 5, text: "a".repeat(n) })),
      seconds: 10,
    });
    store.savePart("live", id, 1_000_001, JSON.stringify({ to: 4, value: null }));
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", false, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(asked.some((a) => a.system.startsWith("You correct"))).toBe(false);
    expect(store.getRecording(id)?.stage).toBe(summary.CORRECTED);
  });
  it("Go on counts only the steps of its own total, not a note from a run whose parts have moved", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [1000, 1000, 2500, 2500].map((n, i) => ({ voice: i % 2, at: i * 5, text: "a".repeat(n) })),
      seconds: 10,
    });
    store.savePart("live", id, 1_000_001, JSON.stringify({ to: 4, value: null }));
    store.savePart("live", id, 3, JSON.stringify({ to: 4, value: null }));
    reply = () => 500;
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", false, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed", done: 1, total: 2 });
    expect(asked.some((a) => a.system.startsWith("You correct"))).toBe(false);
  });
  it("Go on after the summary failed keeps the notes, even when a word correction changed the lengths", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    const big = "a".repeat(4781);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [big, big, big, big, big, "ok"].map((text, i) => ({ voice: i % 2, at: i * 5, text })),
      seconds: 10,
    });
    const fixed = JSON.stringify({ lines: [{ line: 1, text: "a".repeat(4782) }] });
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return 500;
      if (a.system.startsWith("You correct")) return fixed;
      return PART;
    };
    expect(await summaries.startSummary(id, "litellm:team/chat", true, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(store.jobView(id)?.state).toBe("failed");
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", false, "live")).toMatchObject({ ok: true });
    await settled(id);
    expect(asked.map((a) => a.text.slice(0, 6))).toEqual(["Notes:"]);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
    // About 4 s of work on long lines: the default 5 s is too tight on a busy CI runner.
  }, 30_000);
  it("Go on with a local model after a LiteLLM run asks only for what has no notes", async () => {
    db.setSecret("llmKey", "secret-key");
    db.saveSettings({ llmUrl: server() });
    // A remote model reads 24,000 characters a part, so 80 lines make two parts; both are saved before the summary fails.
    const id = await add(80);
    reply = (a) => (a.text.startsWith("Notes:") ? 500 : PART);
    await summaries.startSummary(id, "litellm:team/chat", true, "live");
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed" });
    asked = [];
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    await summaries.startSummary(id, "ollama:small:4b", false, "live");
    await settled(id);
    expect(asked.map((a) => a.text.slice(0, 6))).toEqual(["Notes:"]);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
  });
  it("Go on with LiteLLM after a local run asks only for what has no notes", async () => {
    db.setSecret("llmKey", "secret-key");
    db.saveSettings({ llmUrl: server() });
    const id = await add(80);
    reply = (a) => (a.text.startsWith("Notes:") ? 500 : PART);
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed" });
    asked = [];
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    await summaries.startSummary(id, "litellm:team/chat", false, "live");
    await settled(id);
    expect(asked.map((a) => a.text.slice(0, 6))).toEqual(["Notes:"]);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
  });
  it("Go on with LiteLLM writes again the notes whose words it corrected", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: ["פתחתי פול ריקווסט אתמול", "בסדר גמור"].map((text, i) => ({ voice: i, at: i * 5, text })),
      seconds: 10,
    });
    reply = (a) => (a.text.startsWith("Notes:") ? 500 : PART);
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed" });
    reply = (a) => {
      if (a.text.startsWith("Notes:")) return FINAL;
      if (a.system.startsWith("You correct")) {
        return JSON.stringify({ lines: [{ line: 1, text: "פתחתי pull request אתמול" }] });
      }
      return PART;
    };
    asked = [];
    expect(await summaries.startSummary(id, "litellm:team/chat", false, "live")).toMatchObject({ ok: true });
    await settled(id);
    const part = asked.find((a) => !a.system.startsWith("You correct") && !a.text.startsWith("Notes:"));
    expect(part?.text).toContain("pull request");
    expect(asked.at(-1)?.text.startsWith("Notes:")).toBe(true);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
  });
  it("Go on with LiteLLM keeps the notes when its correction changes no words", async () => {
    const heard = ["פתחתי פול ריקווסט אתמול", "בסדר גמור"];
    for (const answer of [{ lines: [] }, { lines: [{ line: 1, text: heard[0] }] }]) {
      const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 2);
      store.saveTranscript("live", id, {
        voices: ["Speaker 1", "Speaker 2"],
        lines: heard.map((text, i) => ({ voice: i, at: i * 5, text })),
        seconds: 10,
      });
      reply = (a) => (a.text.startsWith("Notes:") ? 500 : PART);
      await summaries.startSummary(id, "ollama:small:4b", true, "live");
      await settled(id);
      reply = (a) => {
        if (a.text.startsWith("Notes:")) return FINAL;
        if (a.system.startsWith("You correct")) return JSON.stringify(answer);
        return PART;
      };
      asked = [];
      expect(await summaries.startSummary(id, "litellm:team/chat", false, "live")).toMatchObject({ ok: true });
      await settled(id);
      const notCorrection = asked.filter((a) => !a.system.startsWith("You correct"));
      expect(notCorrection.map((a) => a.text.slice(0, 6))).toEqual(["Notes:"]);
    }
  });
  it("Go on with a local model keeps the saved parts and asks only for the lines between them", async () => {
    const id = await add(80);
    const speakers = Array.from({ length: 20 }, (_, i) => (i % 2 ? "Dana" : "S1"));
    // Saved the way the summary saves a part: the notes read back, with each list in the app's shape.
    const value = {
      notes: "Reviews are slow.",
      decisions: [],
      todos: [{ text: "Add an alert", who: "Dana", line: 2 }],
      raised: [{ text: "Slow reviews", line: 1, who: "" }],
    };
    store.savePart("live", id, 21, JSON.stringify({ to: 40, who: speakers, value }));
    asked = [];
    expect(await summaries.startSummary(id, "ollama:small:4b", false, "live")).toMatchObject({ ok: true });
    await settled(id);
    const nums = asked
      .filter((a) => !a.text.startsWith("Notes:"))
      .flatMap((a) => [...a.text.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1])));
    expect(nums).toEqual([
      ...Array.from({ length: 20 }, (_, i) => i + 1),
      ...Array.from({ length: 40 }, (_, i) => i + 41),
    ]);
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
  });
  it("Go on with another model asks again for parts that had no readable answer", async () => {
    db.setSecret("llmKey", "secret-key");
    db.saveSettings({ llmUrl: server() });
    const id = await add(80);
    reply = () => '{"notes": "cut o';
    await summaries.startSummary(id, "ollama:small:4b", true, "live");
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed" });
    asked = [];
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    await summaries.startSummary(id, "litellm:team/chat", false, "live");
    await settled(id);
    const nums = asked
      .filter((a) => !a.text.startsWith("Notes:"))
      .flatMap((a) => [...a.text.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1])));
    expect(nums).toEqual(Array.from({ length: 80 }, (_, i) => i + 1));
    expect(store.getMeeting(id)?.summary).toBe("All in all, reviews.");
  });
  it("starts a local summary without waiting for LiteLLM", async () => {
    db.saveSettings({ llmUrl: server() });
    const id = await add();
    const never = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", never);
    let timer!: ReturnType<typeof setTimeout>;
    const late = new Promise<string>((ok) => (timer = setTimeout(() => ok("still waiting"), 1000)));
    try {
      const started = summaries.startSummary(id, "ollama:small:4b", true, "live");
      expect(await Promise.race([started, late])).toMatchObject({ ok: true });
      expect(never).not.toHaveBeenCalled();
      await settled(id);
    } finally {
      clearTimeout(timer);
      vi.unstubAllGlobals();
    }
  });
});

describe("sound", () => {
  const call = async (id: number, at: number, body: Uint8Array<ArrayBuffer>, origin = "http://localhost:4747") => {
    const { POST } = await import("@/app/api/sound/[id]/route");
    const req = new Request(`http://localhost:4747/api/sound/${id}?at=${at}`, {
      method: "POST",
      body,
      headers: { origin, host: "localhost:4747" },
    });
    return (await POST(req, { params: Promise.resolve({ id: String(id) }) })).status;
  };
  it("takes pieces in order, repeats included, and refuses gaps, other sites and finished meetings", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 0);
    const piece = new Uint8Array([1, 2, 3, 4]);
    expect(await call(id, 0, piece)).toBe(204);
    expect(await call(id, 4, piece)).toBe(204);
    expect(await call(id, 4, piece)).toBe(204);
    expect(await call(id, 12, piece)).toBe(409);
    expect(await call(id, 1, piece)).toBe(400);
    expect(await call(id, 0, piece, "https://evil.example")).toBe(403);
    expect(await call(id + 50, 0, piece)).toBe(404);
    const { GET } = await import("@/app/api/sound/[id]/route");
    const get = (range?: string) =>
      GET(new Request("http://localhost:4747/", { headers: range ? { range } : {} }), {
        params: Promise.resolve({ id: String(id) }),
      });
    const whole = new Uint8Array(await (await get()).arrayBuffer());
    expect(whole.length).toBe(44 + 8);
    const part = await get("bytes=42-46");
    expect(part.status).toBe(206);
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([...whole.slice(42, 47)]);
    store.setRecording("live", id, { state: "done" });
    expect(await call(id, 8, piece)).toBe(404);
    await actions.removeMeeting(id, "live");
    expect((await get()).status).toBe(404);
  });

  it("sets the quiet flag from ?quiet=1 and clears it on a piece without it", async () => {
    const { soundFile, RECORDED } = await import("@/lib/meetings/recording");
    const { POST } = await import("@/app/api/sound/[id]/route");
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 0);
    const flag = `${soundFile(id, RECORDED)}.quiet`;
    const send = (at: number, query: string) =>
      POST(
        new Request(`http://localhost:4747/api/sound/${id}?at=${at}${query}`, {
          method: "POST",
          body: new Uint8Array([1, 2, 3, 4]),
          headers: { origin: "http://localhost:4747", host: "localhost:4747" },
        }),
        { params: Promise.resolve({ id: String(id) }) },
      );
    expect((await send(0, "&quiet=1")).status).toBe(204);
    expect(existsSync(flag)).toBe(true);
    expect((await send(4, "")).status).toBe(204);
    expect(existsSync(flag)).toBe(false);
  });

  it("says the computer is on battery to a page that asks, and keeps the captions quiet", async () => {
    const { soundFile, RECORDED } = await import("@/lib/meetings/recording");
    const { POST } = await import("@/app/api/sound/[id]/route");
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 0);
    const flag = `${soundFile(id, RECORDED)}.quiet`;
    const send = (at: number, asks: Record<string, string>) =>
      POST(
        new Request(`http://localhost:4747/api/sound/${id}?at=${at}`, {
          method: "POST",
          body: new Uint8Array([1, 2, 3, 4]),
          headers: { origin: "http://localhost:4747", host: "localhost:4747", ...asks },
        }),
        { params: Promise.resolve({ id: String(id) }) },
      );
    power.onBattery.mockReturnValue(true);
    try {
      const asked = await send(0, { "x-ask-power": "1" });
      expect(asked.headers.get("x-on-battery")).toBe("1");
      expect(existsSync(flag)).toBe(true);
      // A page whose browser tells the power itself does not ask, and is not overruled.
      const silent = await send(4, {});
      expect(silent.headers.get("x-on-battery")).toBeNull();
      expect(existsSync(flag)).toBe(false);
    } finally {
      power.onBattery.mockReturnValue(false);
    }
  });

  it("keeps taking the pieces of a live recording after the switch to the sample team", async () => {
    const id = store.addRecording({ title: "R", day: "2026-01-05", kind: "retro" }, 0);
    const piece = new Uint8Array([1, 2, 3, 4]);
    expect(await call(id, 0, piece)).toBe(204);
    db.setMode("demo");
    const status = await call(id, 4, piece);
    db.setMode("live");
    expect(status).toBe(204);
    expect(statSync(join(dir, "sound", `live-${id}.pcm`)).size).toBe(8);
    expect(existsSync(join(dir, "sound", `demo-${id}.pcm`))).toBe(false);
    await actions.removeMeeting(id, "live");
  });
});
