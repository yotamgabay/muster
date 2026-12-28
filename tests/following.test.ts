import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

const dir = mkdtempSync(join(tmpdir(), "muster-following-"));
let actions: typeof import("@/app/meetings/actions");
let recording: typeof import("@/lib/meetings/recording");
let store: typeof import("@/lib/meetings/store");
let db: typeof import("@/lib/db");

interface Fake extends EventEmitter {
  stdout: PassThrough;
  kill: ReturnType<typeof vi.fn>;
}
/** Every worker started, so that each one can be closed after its test. */
const children: Fake[] = [];
const spawned = vi.mocked(spawn);

const about = { title: "Sprint review", day: "2026-03-02", kind: "retro" as const };
const bytes = new Uint8Array(3200).fill(1);
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  actions = await import("@/app/meetings/actions");
  recording = await import("@/lib/meetings/recording");
  store = await import("@/lib/meetings/store");
  db.setMode("live");
  spawned.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn() });
    children.push(child);
    return child as never;
  });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  for (const child of children.splice(0)) child.emit("close", 0);
  spawned.mockClear();
});

describe("following a recording", () => {
  it("follows only a recording that asks for it, and an uploaded file does not", async () => {
    expect((await actions.startRecording(about, 2)).ok).toBe(true);
    expect(spawned).not.toHaveBeenCalled();

    expect((await actions.startRecording(about, 2, true)).ok).toBe(true);
    expect(spawned).toHaveBeenCalledTimes(1);
    expect(spawned.mock.calls[0]?.[1]).toContain("--live");
  });

  it("passes the words model as the last argument, with --live and without", async () => {
    db.saveSettings({ wordsModel: "accurate" });
    await actions.startRecording(about, 2, true);
    const following = spawned.mock.calls[0]?.[1] ?? [];
    expect(following).toContain("--live");
    expect(following.at(-1)).toBe("accurate");

    const other = (await actions.startRecording(about, 2)).id as number;
    writeSound(other);
    recording.transcribe(other, 2);
    const transcript = spawned.mock.calls.at(-1)?.[1] ?? [];
    expect(transcript).not.toContain("--live");
    expect(transcript.at(-1)).toBe("accurate");
    db.saveSettings({ wordsModel: "fast" });
  });

  it("stops the follower of a recording before another meeting is transcribed", async () => {
    const b = (await actions.startRecording(about, 2, true)).id as number;
    const a = (await actions.startRecording(about, 2)).id as number;
    writeSound(a);
    const follower = children[0] as Fake;

    recording.transcribe(a, 2);

    expect(follower.kill).toHaveBeenCalled();
    expect(spawned).toHaveBeenCalledTimes(2);
    expect(follower.kill.mock.invocationCallOrder[0]).toBeLessThan(spawned.mock.invocationCallOrder[1] ?? 0);
    expect(recording.lastWords(b)).toBeUndefined();
  });

  it("starts a transcript at once after the follower was stopped while it was finishing", async () => {
    const id = (await actions.startRecording(about, 2, true)).id as number;
    writeSound(id);
    await actions.startTranscript(id, 2);
    expect(store.getRecording(id)?.state).toBe("working");

    await actions.stopTranscript(id, "live");
    expect(store.getRecording(id)).toMatchObject({ state: "failed", message: "Stopped." });

    expect((await actions.startTranscript(id, 2)).ok).toBe(true);
    expect(spawned).toHaveBeenCalledTimes(2);
    expect(spawned.mock.calls[1]?.[1]).not.toContain("--live");

    children[0]?.emit("close", 0);
    expect(store.getRecording(id)?.state).toBe("working");
  });

  it("does not let a stopped transcript overwrite a new one when it closes", async () => {
    const id = (await actions.startRecording(about, 2)).id as number;
    writeSound(id);
    recording.transcribe(id, 2);
    expect(store.getRecording(id)?.state).toBe("working");

    recording.stopTranscribing(id);
    expect(store.getRecording(id)).toMatchObject({ state: "failed", message: "Stopped." });

    recording.transcribe(id, 2);
    children[0]?.emit("close", 0);
    expect(spawned).toHaveBeenCalledTimes(2);
    expect(store.getRecording(id)?.state).toBe("working");
  });

  it("keeps a saved transcript done when it is stopped afterwards", async () => {
    const stopped = (await actions.startRecording(about, 2)).id as number;
    writeSound(stopped);
    recording.transcribe(stopped, 2);
    recording.stopTranscribing(stopped);
    expect(store.getRecording(stopped)).toMatchObject({ state: "failed", message: "Stopped." });

    const saved = (await actions.startRecording(about, 2)).id as number;
    writeSound(saved);
    recording.transcribe(saved, 2);
    children[children.length - 1]?.stdout.write(
      `${JSON.stringify({ segments: [{ speaker: 0, start: 0, end: 1, text: "Hello" }], seconds: 1 })}\n`,
    );
    await settle();
    expect(store.getRecording(saved)?.state).toBe("done");

    recording.stopTranscribing(saved);
    expect(store.getRecording(saved)?.state).toBe("done");
  });

  it("stops the follower when a recording has no sound", async () => {
    const id = (await actions.startRecording(about, 2, true)).id as number;
    const follower = children[0] as Fake;

    expect(await actions.startTranscript(id, 2)).toEqual({ ok: false, message: "Nothing was recorded." });
    expect(follower.kill).toHaveBeenCalled();
  });

  it("transcribes a recording with a follower after the switch to the sample team", async () => {
    const id = (await actions.startRecording(about, 2, true)).id as number;
    writeSound(id);
    db.setMode("demo");
    const started = await actions.startTranscript(id, 2);
    db.setMode("live");
    expect(started.ok).toBe(true);
    expect(store.getRecording(id)?.state).toBe("working");

    await actions.stopTranscript(id, "live");
  });

  it("transcribes a recording without a follower after the switch to the sample team", async () => {
    const id = (await actions.startRecording(about, 2)).id as number;
    writeSound(id);
    db.setMode("demo");
    const started = await actions.startTranscript(id, 2);
    db.setMode("live");
    expect(started.ok).toBe(true);
    expect(store.getRecording(id)?.state).toBe("working");
  });

  it("refuses to transcribe again while a summary of the same meeting is running", async () => {
    const id = (await actions.startRecording(about, 2)).id as number;
    writeSound(id);
    store.setRecording("live", id, { state: "done" });
    store.startJob("live", id, 1, true);

    expect(await actions.startTranscript(id, 2, "live")).toEqual({
      ok: false,
      message: "A summary of this meeting is being written. Wait until it is finished, or stop it first.",
    });
    expect(spawned).not.toHaveBeenCalled();
    expect(store.getRecording(id)?.state).toBe("done");
    expect(store.stillRunning("live", id)).toBe(true);
  });

  it("keeps a done meeting done when another meeting is being transcribed", async () => {
    const busy = (await actions.startRecording(about, 2)).id as number;
    writeSound(busy);
    recording.transcribe(busy, 2);

    const again = (await actions.startRecording(about, 2)).id as number;
    writeSound(again);
    store.setRecording("live", again, { state: "done" });

    expect(await actions.startTranscript(again, 2, "live")).toEqual({
      ok: false,
      message: "Another recording is being transcribed. Start this one when that is finished.",
    });
    expect(store.getRecording(again)).toMatchObject({ state: "done" });
  });

  it("keeps a failed meeting and its message when another meeting is being transcribed", async () => {
    const busy = (await actions.startRecording(about, 2)).id as number;
    writeSound(busy);
    recording.transcribe(busy, 2);

    const failed = (await actions.startRecording(about, 2)).id as number;
    writeSound(failed);
    store.setRecording("live", failed, { state: "failed", message: "Stopped." });

    expect((await actions.startTranscript(failed, 2, "live")).ok).toBe(false);
    expect(store.getRecording(failed)).toMatchObject({ state: "failed", message: "Stopped." });
  });

  it("saves a recording that is still open with the chosen number of people when another is being transcribed", async () => {
    const busy = (await actions.startRecording(about, 2)).id as number;
    writeSound(busy);
    recording.transcribe(busy, 2);

    const open = (await actions.startRecording(about, 2)).id as number;
    writeSound(open);

    expect((await actions.startTranscript(open, 3, "live")).ok).toBe(false);
    expect(store.getRecording(open)).toMatchObject({ state: "saved", people: 3 });
  });

  it("keeps the words before the names in memory only, and drops them once the transcript is saved", async () => {
    const id = (await actions.startRecording(about, 2)).id as number;
    writeSound(id);
    recording.transcribe(id, 2);
    const child = children.at(-1) as Fake;

    child.stdout.write(`${JSON.stringify({ draft: [{ at: 0, text: "Ship the build on Friday." }] })}\n`);
    await settle();
    expect(recording.draftOf(id)).toEqual([{ at: 0, text: "Ship the build on Friday." }]);
    expect(store.listLines(id)).toEqual([]);

    child.stdout.write(
      `${JSON.stringify({ segments: [{ speaker: 0, start: 0, end: 1, text: "Ship the build on Friday." }], seconds: 1 })}\n`,
    );
    await settle();
    expect(recording.draftOf(id)).toBeUndefined();
    expect(store.getRecording(id)?.state).toBe("done");
  });
});

/** Writes sound for a meeting, as the recorder would have sent it. */
function writeSound(id: number) {
  recording.writeSound(id, 0, bytes);
}
