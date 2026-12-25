import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

type Ask = { system: string; text: string; keep_alive: unknown };
type Reply = string | number | Promise<string>;
const dir = mkdtempSync(join(tmpdir(), "muster-meetings-"));
let ollama: Server;
let asked: Ask[] = [];
let reply: (a: Ask, nth: number) => Reply;
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let summary: typeof import("@/lib/meetings/summary");

beforeAll(async () => {
  ollama = createServer(async (req, res) => {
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
    else res.end(JSON.stringify({ message: { content: r } }));
  });
  await new Promise<void>((ok) => ollama.listen(0, "127.0.0.1", ok));
  process.env.MUSTER_OLLAMA_PORT = String((ollama.address() as AddressInfo).port);
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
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
  await actions.setVoice(store.listVoices(id)[1]!.id, null, "Dana");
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
    await actions.setVoice(first!.id, person, "");
    db.deleteMember(person);
    expect(store.listVoices(id).map((v) => store.voiceName(v, []))).toEqual(["Noor", "Dana"]);
    expect(store.searchLines("aaa")).toHaveLength(2);
    expect(store.searchLines("%")).toEqual([]);
    await actions.removeMeeting(id);
    expect(store.listLines(id)).toEqual([]);
  });
});

describe("the summary", () => {
  it("reads each part, keeps only sources the model could see, and frees the memory at the end", async () => {
    const id = await add(40);
    expect((await actions.startSummary(id, "small:4b", true)).ok).toBe(true);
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
    expect(todos.map((t) => [t.text, t.voiceId, t.line])).toEqual([
      ["Add an alert", dana, 2],
      ["Invented", null, null],
    ]);
  });
  it("replaces its own points only: ticked and added ones stay", async () => {
    const id = await add();
    await actions.createPoint(id, "todo", "Mine");
    await actions.startSummary(id, "small:4b", true);
    await settled(id);
    await actions.tickPoint(store.listPoints(id).find((p) => p.text === "Add an alert")!.id, true);
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : JSON.stringify({ notes: "Nothing." }));
    await actions.startSummary(id, "small:4b", true);
    await settled(id);
    const todos = store.listPoints(id).filter((p) => p.kind === "todo");
    expect(todos.map((t) => t.text).sort()).toEqual(["Add an alert", "Mine"]);
    expect(store.openTodos().some((t) => t.meetingId === id && t.text === "Mine")).toBe(true);
  });
  it("tries an unreadable part again, then goes on without it and says so", async () => {
    const id = await add(40);
    const bad = "[1] ";
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : a.text.startsWith(bad) ? '{"notes": "cut o' : PART);
    await actions.startSummary(id, "small:4b", true);
    await settled(id);
    expect(asked.filter((a) => a.text.startsWith(bad))).toHaveLength(2);
    expect(store.getMeeting(id)?.missed).toBe(1);
  });
  it("keeps finished parts after a failure and goes on from there", async () => {
    const id = await add(40);
    reply = (_, nth) => (nth === 2 ? 500 : PART);
    await actions.startSummary(id, "small:4b", true);
    await settled(id);
    expect(store.jobView(id)).toMatchObject({ state: "failed", done: 1 });
    expect(store.getMeeting(id)?.summary).toBe("");
    asked = [];
    reply = (a) => (a.text.startsWith("Notes:") ? FINAL : PART);
    await actions.startSummary(id, "small:4b", false);
    await settled(id);
    expect(asked.some((a) => a.text.startsWith("[1] "))).toBe(false);
    expect(store.getMeeting(id)?.summary).not.toBe("");
  });
  it("runs one at a time and stops when asked", async () => {
    const [a, b] = [await add(), await add()];
    let answer = (_: string) => {};
    reply = () => new Promise<string>((ok) => (answer = ok));
    await actions.startSummary(a, "small:4b", true);
    expect((await actions.startSummary(b, "small:4b", true)).ok).toBe(false);
    await actions.stopSummary(a);
    expect(store.jobView(a)).toMatchObject({ state: "failed", message: "Stopped." });
    await new Promise((r) => setTimeout(r, 2300));
    answer(PART);
    expect(store.getMeeting(a)?.summary).toBe("");
    expect(store.runningJob()).toBeNull();
  });
  it("never offers a model that runs in the cloud", async () => {
    const { localModels } = await import("@/lib/meetings/ollama");
    expect(await localModels()).toEqual(["small:4b"]);
    const id = await add();
    expect((await actions.startSummary(id, "big:cloud", true)).ok).toBe(false);
  });
});
