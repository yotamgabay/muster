import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Line } from "@/app/meetings/[id]/find";
import { mmss } from "@/app/meetings/shared";
import { ShellProvider } from "@/components/shell-context";

// There is no DOM here: the column's starting state stands in for a picked line or typed words.
const state = vi.hoisted(() => ({ current: 0, words: "" }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (value: unknown) => react.useState(value === 0 ? state.current : value === "" ? state.words : value),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "muster-transcript-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let find: typeof import("@/app/meetings/[id]/find");
let StringsProvider: typeof import("@/components/strings").StringsProvider;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  find = await import("@/app/meetings/[id]/find");
  ({ StringsProvider } = await import("@/components/strings"));
  db.setMode("live");
});
afterEach(() => {
  state.current = 0;
  state.words = "";
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const line = (n: number, at: number | null, text: string, who = "Dana"): Line => ({
  n,
  voiceId: n,
  at,
  text,
  who,
  label: `Speaker ${n}`,
  unnamed: false,
  unchecked: false,
});
const lines = [line(1, 0, "Ship the build on Friday."), line(2, 65, "Agreed.", "Noor")];
const topics = [
  { startSec: 5, title: "Release" },
  { startSec: 60, title: "Testing" },
];
const column = (lang: "en" | "he", props: object = {}) =>
  renderToStaticMarkup(
    createElement(
      ShellProvider,
      { demo: false, team: [] },
      createElement(
        StringsProvider,
        { lang },
        createElement(find.Transcript, {
          lines,
          lanes: [
            { name: "Dana", voices: [1] },
            { name: "Noor", voices: [2] },
          ],
          people: ["Dana", "Noor"],
          unchecked: [],
          points: [],
          topics,
          sound: true,
          writing: false,
          oneOnOne: false,
          meetingId: 1,
          from: "live",
          ...props,
        }),
      ),
    ),
  );

describe("the transcript column", () => {
  it("writes each line's time as minutes and seconds, both two digits, as the design does", () => {
    expect(mmss(0)).toBe("00:00");
    expect(mmss(65.9)).toBe("01:05");
    expect(mmss(600)).toBe("10:00");
  });

  it("reads in Hebrew, with no English wrapper", () => {
    const html = column("he");
    expect(html).toContain(">תמלול</h2>");
    expect(html).toContain('placeholder="חיפוש בתמלול"');
    expect(html).toContain('aria-label="ניגון מ-01:05"');
    expect(html).not.toContain('lang="en"');
    expect(html).not.toContain("Search");
  });

  it("gives each line its avatar, name, time, words and the icons of its points", () => {
    const points = [
      { line: 1, kind: "todo" },
      { line: 1, kind: "decision" },
      { line: 1, kind: "question" },
      { line: 2, kind: "change" },
    ];
    const [, first, second] = column("en", { points }).split("<li");
    expect(first).toContain(">D</span>");
    expect(first).toContain("<bdi>Dana</bdi>");
    expect(first).toContain(">00:00</button>");
    expect(first).toContain("Ship the build on Friday.");
    for (const label of ["Task", "Decision", "Open question"]) expect(first).toContain(`aria-label="${label}"`);
    expect(second).toContain(">To change</span>");
    const oneOnOne = column("en", { points, oneOnOne: true });
    expect(oneOnOne).toContain('aria-label="Agreed points"');
    expect(oneOnOne).toContain('aria-label="Follow-ups"');
  });

  it("writes a topic's title where it starts, also among the lines a search leaves", () => {
    const talk = [line(1, 0, "build"), line(2, 30, "no"), line(3, 70, "build"), line(4, null, "build")];
    expect(find.arrange(talk, topics, "", "").map((s) => s.heading)).toEqual(["Release", null, "Testing", null]);
    expect(find.arrange(talk, topics, "build", "").map((s) => [s.hidden, s.heading])).toEqual([
      [false, "Release"],
      [true, null],
      [false, "Testing"],
      [false, null],
    ]);
    expect(find.arrange(talk, [], "", "").every((s) => s.heading === null)).toBe(true);
  });

  it("offers the two actions on the current line only, and none while the transcript is written", () => {
    expect(column("en")).not.toContain("Add a task from this");
    state.current = 2;
    const [, first, second] = column("en").split("<li");
    expect(first).not.toContain("Fix text");
    expect(second).toContain("Add a task from this");
    expect(second).toContain("Fix text");
    expect(column("en", { writing: true })).not.toContain("Add a task from this");
  });

  it("hides the lines without the words, and says so when none has them", () => {
    state.words = "friday";
    const [, first, second] = column("en").split("<li");
    expect(first).not.toContain('hidden=""');
    expect(second).toContain('hidden=""');
    state.words = "zebra";
    expect(column("en")).toContain("No lines match.");
  });

  it("follows the position, and keeps the picked line of two that start together", () => {
    const talk = [line(1, 0, "a"), line(2, 10, "b"), line(3, 10, "c")];
    expect(find.lineAt(talk, 4, 0)).toBe(1);
    expect(find.lineAt(talk, 10, 2)).toBe(2);
    expect(find.lineAt(talk, 11, 1)).toBe(3);
  });
});

/** A recorded meeting, so that it can be set to be transcribed again. */
const meeting = () => {
  const id = store.addRecording({ title: "Retro", day: "2026-01-05", kind: "retro" }, 2);
  store.saveTranscript("live", id, {
    voices: ["Speaker 1", "Speaker 2"],
    lines: [
      { voice: 0, at: 0, text: "Ship the build on Friday." },
      { voice: 1, at: 5, text: "Agreed." },
    ],
    seconds: 10,
  });
  return id;
};

describe("fixing a line", () => {
  it("keeps the first words, and refuses an old page, empty words and a meeting being written", async () => {
    const id = meeting();
    expect((await actions.saveLine(id, 1, "Ship it on Monday.", "live")).ok).toBe(true);
    expect(store.listLines(id)[0]).toMatchObject({
      text: "Ship it on Monday.",
      originalText: "Ship the build on Friday.",
    });
    expect((await actions.saveLine(id, 1, "Other", "demo")).ok).toBe(false);
    expect((await actions.saveLine(id, 1, "  ", "live")).ok).toBe(false);
    store.startJob("live", id, 1, true);
    expect((await actions.saveLine(id, 1, "Other", "live")).ok).toBe(false);
    store.failJob("live", id, "Stopped.");
    store.setRecording("live", id, { state: "working" });
    expect((await actions.saveLine(id, 1, "Other", "live")).ok).toBe(false);
    expect(store.listLines(id)[0]!.text).toBe("Ship it on Monday.");
    store.deleteMeeting(id);
  });
});

describe("a task added from a line", () => {
  it("belongs to a confirmed voice only, and points at its line", async () => {
    const id = meeting();
    const [confirmed, suggested] = store.listVoices(id);
    store.nameVoice(confirmed!.id, { name: "Dana" });
    store.nameVoice(suggested!.id, { name: "Noor" });
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(suggested!.id);

    const first = await actions.addTaskFromLine(id, 1, "New task", "live");
    const second = await actions.addTaskFromLine(id, 2, "New task", "live");
    expect(store.pointById(first.id!)).toMatchObject({ kind: "todo", line: 1, voiceId: confirmed!.id });
    expect(store.pointById(second.id!)).toMatchObject({ kind: "todo", line: 2, voiceId: null });
    store.nameVoice(confirmed!.id, { name: "" });
    const unnamed = await actions.addTaskFromLine(id, 1, "New task", "live");
    expect(store.pointById(unnamed.id!)?.voiceId).toBeNull();
    expect((await actions.addTaskFromLine(id, 9, "New task", "live")).ok).toBe(false);
    store.deleteMeeting(id);
  });

  it("has no line once the meeting is transcribed again", async () => {
    const id = meeting();
    store.setRecording("live", id, { state: "working" });
    expect((await actions.addTaskFromLine(id, 1, "New task", "live")).ok).toBe(false);
    store.setRecording("live", id, { state: "done" });
    const added = await actions.addTaskFromLine(id, 1, "New task", "live");
    store.saveTranscript("live", id, { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "New." }], seconds: 5 });
    expect(store.pointById(added.id!)?.line).toBeNull();
    store.deleteMeeting(id);
  });
});
