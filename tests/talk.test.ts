import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as talk from "@/lib/talk";
import { sayWords } from "@/worker/transcribe";

// The worker is a child process here: spawn is replaced, so no speech model runs and no process is started.
const mocks = vi.hoisted(() => ({ spawn: vi.fn(), replies: [] as (string | null)[] }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: mocks.spawn,
}));

const WORKER = fileURLToPath(new URL("../src/worker/transcribe.ts", import.meta.url));
const ORIGIN = "http://localhost:4747";
const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };
const sound = new Uint8Array(9_600);

const dir = mkdtempSync(join(tmpdir(), "muster-talk-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let recording: typeof import("@/lib/meetings/recording");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  recording = await import("@/lib/meetings/recording");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A worker that answers `reply` once its sound is in; with null it answers only when it is stopped. */
function fakeChild(reply: string | null) {
  const child = new EventEmitter() as EventEmitter & {
    stdin: Writable;
    stdout: PassThrough;
    kill: ReturnType<typeof vi.fn>;
  };
  child.stdout = new PassThrough();
  child.stdin = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
    final(done) {
      if (reply !== null) child.stdout.end(`${reply}\n`);
      done();
    },
  });
  child.kill = vi.fn(() => {
    child.stdout.end();
    return true;
  });
  child.stdout.on("end", () => child.emit("close", 0));
  return child;
}

beforeEach(() => {
  mocks.spawn.mockReset();
  mocks.spawn.mockImplementation(() => fakeChild(mocks.replies.shift() ?? null));
  mocks.replies.length = 0;
});

/** Calls POST /api/talk. The Origin is this computer's unless `origin` says otherwise; `null` sends none. */
async function post(
  body: Uint8Array<ArrayBuffer>,
  { origin = ORIGIN, signal }: { origin?: string | null; signal?: AbortSignal } = {},
) {
  const headers = new Headers({ host: "localhost:4747" });
  if (origin !== null) headers.set("origin", origin);
  // Imported here, so the data folder is set first.
  const { POST } = await import("@/app/api/talk/route");
  const res = await POST(new Request("http://localhost:4747/api/talk", { method: "POST", headers, body, signal }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** Every file under a folder, with its size, so a change shows. */
const snapshot = (root: string) =>
  readdirSync(root, { recursive: true })
    .map(String)
    .sort()
    .map((f) => `${f}:${statSync(join(root, f)).size}`);

describe("a talk", () => {
  it("joins its pieces in order", () => {
    expect([...talk.join([Int16Array.of(1, 2), Int16Array.of(3)])]).toEqual([1, 2, 3]);
    expect(talk.join([])).toEqual(new Int16Array(0));
  });

  it("is cut off at 30 seconds", () => {
    const long = [new Int16Array(20 * 16_000), new Int16Array(20 * 16_000)];
    expect(talk.join(long).length).toBe(talk.MAX_SECONDS * 16_000);
    expect(talk.MAX_SECONDS).toBe(30);
  });
});

describe("sayWords", () => {
  /** A recognizer that gives the results in turn, one per piece. */
  const recognizer = (results: { text: string; tokens: string[]; timestamps: number[] }[]) => {
    const queue = [...results];
    return {
      createStream: () => ({ acceptWaveform: () => {}, setOption: () => {} }),
      decodeAsync: vi.fn(async () => queue.shift() ?? { text: "", tokens: [], timestamps: [] }),
    };
  };
  const twoPieces = () => [
    { start: 0, end: 1 },
    { start: 2, end: 3 },
  ];
  const samples = () => new Float32Array(4 * 16_000).fill(0.1);

  it("joins the words of the fast model in order, with their pieces", async () => {
    const r = recognizer([
      { text: "שלום", tokens: [" ש", "לום"], timestamps: [0, 0.1] },
      { text: "לכם", tokens: [" לכם"], timestamps: [0.2] },
    ]);
    expect(await sayWords(r as never, twoPieces, samples(), "fast")).toBe("שלום לכם");
  });

  it("joins the pieces of the accurate model in order, trimmed", async () => {
    const r = recognizer([
      { text: " שלום ", tokens: [], timestamps: [] },
      { text: "לכם", tokens: [], timestamps: [] },
    ]);
    expect(await sayWords(r as never, twoPieces, samples(), "accurate")).toBe("שלום לכם");
  });

  it("gives nothing, and asks for nothing, when no speech is found", async () => {
    const r = recognizer([]);
    expect(await sayWords(r as never, () => [], samples(), "fast")).toBe("");
    expect(await sayWords(r as never, () => [], samples(), "accurate")).toBe("");
    expect(r.decodeAsync).not.toHaveBeenCalled();
  });
});

describe("the --say mode of the worker", () => {
  it("says the speech model is missing, and downloads nothing into the folder", () => {
    const models = mkdtempSync(join(tmpdir(), "muster-say-"));
    try {
      const run = spawnSync(process.execPath, ["--no-warnings", WORKER, "--say", models, "fast"], {
        input: Buffer.alloc(32_000),
        encoding: "utf8",
      });
      expect(run.status).toBe(1);
      expect(run.stdout).toContain("The speech model is not on this computer yet.");
      expect(readdirSync(models)).toEqual([]);
    } finally {
      rmSync(models, { recursive: true, force: true });
    }
  });
});

describe("POST /api/talk", () => {
  it("refuses a wrong or missing Origin with 403, and starts no worker", async () => {
    expect(await post(sound, { origin: "http://evil.example:4747" })).toEqual({
      status: 403,
      body: { message: "Not allowed." },
    });
    expect(await post(sound, { origin: "null" })).toMatchObject({ status: 403 });
    expect(await post(sound, { origin: null })).toMatchObject({ status: 403 });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("refuses while a meeting is recorded, and starts no worker", async () => {
    const id = store.addRecording(about, 2);
    recording.writeSound(id, 0, new Uint8Array(4), "live");
    try {
      expect(await post(sound)).toEqual({
        status: 409,
        body: { code: "RECORDING", message: talk.RECORDING },
      });
      expect(mocks.spawn).not.toHaveBeenCalled();
    } finally {
      store.deleteMeeting(id);
      recording.deleteSound(id);
    }
  });

  it("refuses while a meeting is transcribed, and starts no worker", async () => {
    const jobs = globalThis as { musterJobs?: Map<string, unknown> };
    jobs.musterJobs ??= new Map();
    jobs.musterJobs.set("live-1", {});
    try {
      expect(await post(sound)).toEqual({
        status: 409,
        body: { code: "TRANSCRIBING", message: talk.TRANSCRIBING },
      });
      expect(mocks.spawn).not.toHaveBeenCalled();
    } finally {
      jobs.musterJobs.delete("live-1");
    }
  });

  it("refuses sound that is too short, odd or too big, and starts no worker", async () => {
    expect((await post(new Uint8Array(9_598))).status).toBe(400);
    expect((await post(new Uint8Array(9_601))).status).toBe(400);
    expect((await post(new Uint8Array(talk.MAX_BYTES + 2))).status).toBe(413);
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("answers with what was said, and changes nothing under the data folder", async () => {
    const before = snapshot(dir);
    mocks.replies.push(JSON.stringify({ said: "שלום לכם" }));
    expect(await post(sound)).toEqual({ status: 200, body: { text: "שלום לכם" } });
    expect(mocks.spawn).toHaveBeenCalledWith(process.execPath, expect.arrayContaining(["--say"]), expect.anything());
    expect(snapshot(dir)).toEqual(before);
  });

  it("hears one talk at a time, and stops the worker when the request is aborted", async () => {
    mocks.replies.push(null);
    const ctrl = new AbortController();
    const first = post(sound, { signal: ctrl.signal });
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(1));
    expect(await post(sound)).toMatchObject({ status: 409 });
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    ctrl.abort();
    expect(await first).toEqual({ status: 500, body: { message: "The speech engine stopped unexpectedly." } });
    const worker = mocks.spawn.mock.results[0]?.value as { kill: ReturnType<typeof vi.fn> };
    expect(worker.kill).toHaveBeenCalled();
    mocks.replies.push(JSON.stringify({ said: "ok" }));
    expect(await post(sound)).toEqual({ status: 200, body: { text: "ok" } });
  });
});

describe("the Hold to talk button", () => {
  it("is disabled, with the reason, while a meeting is recorded", async () => {
    const { TalkButton } = await import("@/components/talk-button");
    const html = renderToStaticMarkup(createElement(TalkButton, { recording: true, onText: () => {} }));
    expect(html).toMatch(/<button[^>]* disabled=""/);
    expect(html).toContain("Hold to talk");
    expect(html).toContain("talk to Shlomi while a meeting is being recorded.");
  });

  it("is enabled, with no picture of Shlomi beside it, while no meeting is recorded", async () => {
    const { TalkButton } = await import("@/components/talk-button");
    const html = renderToStaticMarkup(createElement(TalkButton, { recording: false, onText: () => {} }));
    expect(html).not.toMatch(/<button[^>]* disabled=""/);
    expect(html).toContain("Hold to talk");
    // Shlomi appears only beside his answers (docs/v2/spec.md), not beside the microphone.
    expect(html).not.toContain("monkey");
    expect(html).toContain('role="status"');
  });

  it("puts the text box it is given beside Shlomi, with the microphone button inside its right edge", async () => {
    const { TalkButton } = await import("@/components/talk-button");
    const html = renderToStaticMarkup(
      createElement(
        TalkButton,
        { recording: false, onText: () => {} },
        createElement("input", { type: "text", "aria-label": "Ask Shlomi" }),
      ),
    );
    expect(html).toContain('aria-label="Ask Shlomi"');
    expect(html).toMatch(/<input[^>]*>.*<button[^>]*aria-label="Hold to talk"/);
    expect(html).toMatch(
      /<button[^>]*aria-label="Hold to talk"[^>]*title="Hold to talk"|<button[^>]*title="Hold to talk"/,
    );
    expect(html.indexOf("monkey idle")).toBeLessThan(html.indexOf('aria-label="Ask Shlomi"'));
  });
});
