import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { markers } from "@/app/meetings/[id]/lanes";
import { StringsProvider } from "@/components/strings";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}));
const recorder = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => recorder.state,
  mark: vi.fn(),
  pause: vi.fn(),
  stop: vi.fn(),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-live-screen-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let recording: typeof import("@/lib/meetings/recording");
let actions: typeof import("@/app/meetings/actions");
let LiveRoom: typeof import("@/app/meetings/[id]/live").LiveRoom;
let AutoSummary: typeof import("@/app/meetings/[id]/auto-summary").AutoSummary;
let summaryStep: typeof import("@/app/meetings/[id]/auto-summary").summaryStep;

beforeAll(async () => {
  // Set before anything that reads it is imported.
  process.env.MUSTER_DATA_DIR = dir;
  ({ LiveRoom } = await import("@/app/meetings/[id]/live"));
  ({ AutoSummary, summaryStep } = await import("@/app/meetings/[id]/auto-summary"));
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  recording = await import("@/lib/meetings/recording");
  actions = await import("@/app/meetings/actions");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };
const count = (html: string, s: string) => html.split(s).length - 1;

function room(lang: "en" | "he", state: Record<string, unknown> = {}, people = ["Noa", "Omri"]) {
  recorder.state = {
    id: 1,
    status: "on",
    seconds: 20,
    saved: 10,
    level: 0.2,
    words: [],
    problem: "",
    lines: [{ at: 2, text: "נשחרר ביום חמישי" }],
    now: "ועוד משהו",
    blocks: [{ from: 1, to: 9 }],
    marks: [5],
    ...state,
  };
  const props = { meetingId: 1, title: "Sprint review", day: "2026-01-05", today: "2026-01-05", people };
  return renderToStaticMarkup(createElement(StringsProvider, { lang }, createElement(LiveRoom, props)));
}

describe("the live screen", () => {
  it("has the header, one lane, the marks and the transcript, in that order", () => {
    const html = room("en");
    const order = [
      "Sprint review",
      "Noa, Omri and you",
      'role="timer"',
      ">Mark this moment<",
      ">Stop and summarize<",
      "data-lane",
      "Caught so far",
      ">Pause<",
      "Marked by you",
      "Live transcript",
      "נשחרר ביום חמישי",
      "ועוד משהו",
    ].map((s) => html.indexOf(s));
    expect(order.every((at, i) => at >= 0 && at > (order[i - 1] ?? -1))).toBe(true);
    expect(count(html, "data-lane")).toBe(1);
    expect(html).toContain("saved up to 00:10");
    expect(html).toContain("8s");
  });

  it("names the people beside the lead, with a red timer, in both languages", () => {
    const timer = (html: string) => html.match(/<span dir="ltr" role="timer" class="([^"]*)"/)?.[1] ?? "";
    const en = room("en");
    expect(en).toContain("Noa, Omri and you");
    expect(timer(en)).toContain("text-spark");
    expect(timer(en)).not.toContain("text-accent");
    expect(room("en", {}, [])).not.toContain("and you");
    const he = room("he");
    expect(he).toContain("ואת/ה");
    expect(timer(he)).toContain("text-spark");
    expect(timer(he)).not.toContain("text-accent");
  });

  it("speaks Hebrew, with only the clock and the timeline left to right", () => {
    const html = room("he");
    for (const s of ["סימון הרגע", "עצירה וסיכום", "נקלט עד עכשיו", "תמלול חי", "סימנת את הרגע", "קול לא מזוהה"])
      expect(html).toContain(s);
    expect(count(html, 'dir="ltr"')).toBe(2);
  });

  it("shows the time before the name in a transcript row", () => {
    expect(room("en")).toContain(
      '<span class="tabular-nums text-dim">00:02</span><b class="font-semibold">Unknown voice</b>',
    );
  });

  it("says when words come, when none are there yet", () => {
    const none = { lines: [], now: "", marks: [] };
    expect(room("en", none)).toContain("Listening. Words appear here as people speak.");
    expect(room("en", { ...none, words: null })).toContain("Words appear after you stop.");
  });

  it("says nothing about stopping before anything is saved", () => {
    const none = { lines: [], now: "", marks: [], words: null };
    expect(room("en", { ...none, saved: 0 })).toContain("Listening. Words appear here as people speak.");
    expect(room("en", { ...none, saved: 0 })).not.toContain("Words appear after you stop.");
  });

  it("lays the transcript out by the words in it, and leaves an empty one to the page", () => {
    expect(room("en")).toMatch(/<div dir="rtl" class="min-h-0 flex-1 overflow-y-auto/);
    expect(room("en", { lines: [], now: "", marks: [] })).toContain('<div class="min-h-0 flex-1 overflow-y-auto');
    expect(room("en", { lines: [{ at: 2, text: "Ship it on Thursday" }], now: "", marks: [] })).toMatch(
      /<div dir="ltr" class="min-h-0 flex-1 overflow-y-auto/,
    );
  });
});

describe("marks and the summary request", () => {
  it("stores them without a refresh, and marks go with their meeting", async () => {
    const id = store.addRecording(about, 0);
    cache.revalidatePath.mockClear();
    expect((await actions.addMark(id, 12.5)).ok).toBe(true);
    expect((await actions.addMark(id, 12.5)).ok).toBe(true);
    for (const at of [-1, Number.NaN, "3"]) expect((await actions.addMark(id, at)).ok).toBe(false);
    expect((await actions.addMark(id + 99, 1)).ok).toBe(false);
    expect(store.listMarks(id)).toEqual([12.5]);

    expect(store.wantsSummary(id)).toBe(false);
    expect((await actions.askSummary(id)).ok).toBe(true);
    expect(store.wantsSummary(id)).toBe(true);
    expect(store.getRecording(id)).not.toHaveProperty("summarise");
    expect((await actions.clearSummaryAsk(id, "live")).ok).toBe(true);
    expect(store.wantsSummary(id)).toBe(false);
    expect(cache.revalidatePath).not.toHaveBeenCalled();

    store.deleteMeeting(id);
    expect(store.listMarks(id)).toEqual([]);
  });

  it("puts marks on the review timeline, each on the line being said", () => {
    const lines = [
      { n: 1, voiceId: 1, at: 0, text: "a" },
      { n: 2, voiceId: 1, at: 30, text: "b" },
    ];
    expect(markers([], lines, [10, 35])).toEqual([
      { id: -1, kind: "mark", text: "", at: 10, line: 1 },
      { id: -2, kind: "mark", text: "", at: 35, line: 2 },
    ]);
  });

  it("starts one summary only when asked, ready, long enough and with a model", () => {
    const asked = { wanted: true, ready: true, seconds: 38, model: "m" };
    expect(summaryStep(asked)).toBe("start");
    expect(summaryStep({ ...asked, seconds: 37 })).toBe("short");
    expect(summaryStep({ ...asked, model: "" })).toBe("drop");
    expect(summaryStep({ ...asked, model: "", seconds: 37 })).toBe("short");
    expect(summaryStep({ ...asked, ready: false })).toBe("");
    expect(summaryStep({ ...asked, wanted: false })).toBe("");
  });

  it("says why a short recording has no summary", () => {
    const props = { meetingId: 1, from: "live" as const, wanted: true, ready: true, seconds: 20, model: "m" };
    expect(renderToStaticMarkup(createElement(AutoSummary, props))).toContain("This recording stopped early");
  });
});

describe("live lines", () => {
  it("answers with the unfinished utterance and only the lines after ?after=N", async () => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn() });
    vi.mocked(spawn).mockReturnValue(child as never);
    const id = (await actions.startRecording(about, 2, true)).id as number;
    const say = (report: object) => child.stdout.write(`${JSON.stringify(report)}\n`);
    say({ words: ["one"], now: "", done: { at: 0, text: "one" } });
    say({ words: ["one", "two"], now: "", done: { at: 4, text: "two" } });
    say({ words: ["one", "two", "three"], now: "three" });
    await new Promise((r) => setTimeout(r, 20));

    const { POST } = await import("@/app/api/sound/[id]/route");
    const res = await POST(
      new Request(`http://localhost:4747/api/sound/${id}?at=0&after=1`, {
        method: "POST",
        body: new Uint8Array(4),
        headers: { origin: "http://localhost:4747", host: "localhost:4747" },
      }),
      { params: Promise.resolve({ id: String(id) }) },
    );
    expect(await res.json()).toEqual({
      words: ["one", "two", "three"],
      now: "three",
      lines: [{ at: 4, text: "two" }],
    });
    recording.stopTranscribing(id);
    child.emit("close", 0);
  });

  it("reports the utterance being said, and once it ends, when it began", async () => {
    const { captions } = await import("@/worker/transcribe");
    let tokens: string[] = [];
    let endpoint = false;
    const recognizer = {
      createStream: () => ({ acceptWaveform: () => {} }),
      isReady: () => false,
      decode: () => {},
      getResult: () => ({ tokens, timestamps: tokens.map(() => 0) }),
      isEndpoint: () => endpoint,
      reset: () => {},
    } as unknown as Parameters<typeof captions>[0];
    const sent: unknown[] = [];
    const original = process.send;
    process.send = ((note: unknown, done: () => void) => {
      sent.push(note);
      done();
      return true;
    }) as typeof process.send;
    try {
      const file = recording.soundFile(500, "live");
      const hear = captions(recognizer, file);
      let written = 0;
      const next = async (said: string[], ends: boolean) => {
        [tokens, endpoint] = [said, ends];
        recording.writeSound(500, written, new Uint8Array(64_000), "live"); // two seconds
        written += 64_000;
        await hear();
      };
      await next([" hello"], false);
      await next([" hello", " there"], true);
      await next([], false);
      await next([" bye"], true);
    } finally {
      process.send = original;
    }
    expect(sent).toEqual([
      { words: ["hello"], now: "hello" },
      { words: ["hello", "there"], now: "", done: { at: 0, text: "hello there" } },
      { words: ["hello", "there", "bye"], now: "", done: { at: 6, text: "bye" } },
    ]);
  });
});
