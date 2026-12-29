import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-battery-"));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// The worker is not started here: follow() is replaced, and the rest of the recording module is the real one.
vi.mock("@/lib/meetings/recording", async (original) => ({
  ...(await original<typeof import("@/lib/meetings/recording")>()),
  follow: vi.fn(),
}));

let db: typeof import("@/lib/db");
let rec: typeof import("@/lib/meetings/recording");
let transcribe: typeof import("@/worker/transcribe");
let actions: typeof import("@/app/meetings/actions");
let settings: typeof import("@/app/settings/actions");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  rec = await import("@/lib/meetings/recording");
  transcribe = await import("@/worker/transcribe");
  actions = await import("@/app/meetings/actions");
  settings = await import("@/app/settings/actions");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };

describe("quiet recordings", () => {
  it("setting the quiet flag creates it, and clearing it removes it", () => {
    rec.writeSound(7, 0, new Uint8Array(2), "live");
    const flag = `${rec.soundFile(7, "live")}.quiet`;
    rec.setQuiet(7, true, "live");
    expect(existsSync(flag)).toBe(true);
    rec.setQuiet(7, true, "live"); // a second time changes nothing
    expect(existsSync(flag)).toBe(true);
    rec.setQuiet(7, false, "live");
    expect(existsSync(flag)).toBe(false);
  });

  it("deleting a recording removes the flag too", () => {
    rec.writeSound(8, 0, new Uint8Array(2), "live");
    rec.setQuiet(8, true, "live");
    rec.deleteSound(8);
    expect(existsSync(`${rec.soundFile(8, "live")}.quiet`)).toBe(false);
  });

  it("captions decode nothing while the flag is there, and feed only once 2 s of new sound are in", async () => {
    rec.writeSound(9, 0, new Uint8Array(32_000), "live"); // one second of silence
    const file = rec.soundFile(9, "live");
    const acceptWaveform = vi.fn();
    const isReady = vi.fn(() => false);
    const recognizer = {
      // As in sherpa-onnx: the audio goes into the stream, not the recogniser.
      createStream: () => ({ acceptWaveform }),
      isReady,
      decode: vi.fn(),
      getResult: () => ({ tokens: [], timestamps: [] }),
      isEndpoint: () => false,
      reset: vi.fn(),
    } as unknown as Parameters<typeof transcribe.captions>[0];

    writeFileSync(transcribe.quietFile(file), "");
    const quiet = transcribe.captions(recognizer, file);
    expect(await quiet()).toBe("quiet");
    expect(acceptWaveform).not.toHaveBeenCalled();

    rmSync(transcribe.quietFile(file), { force: true });
    const live = transcribe.captions(recognizer, file);
    // One more second of sound (2 s in all) is needed before anything is decoded.
    expect(await live()).toBeUndefined();
    expect(acceptWaveform).not.toHaveBeenCalled();

    rec.writeSound(9, 32_000, new Uint8Array(32_000), "live");
    expect(await live()).toBeUndefined();
    expect(acceptWaveform).toHaveBeenCalledTimes(1);
  });
});

describe("when the words are written", () => {
  it("defaults to while recording, and only a listed choice is saved", async () => {
    expect(db.getSettings().liveWords).toBe("live");
    expect((await settings.saveLiveWords("live", "sometimes")).ok).toBe(false);
    expect((await settings.saveLiveWords("demo", "after")).ok).toBe(false);
    expect(db.getSettings().liveWords).toBe("live");
  });

  it("with After recording, starting a recording starts no worker; the default starts one", async () => {
    const follow = vi.mocked(rec.follow);
    follow.mockClear();
    expect(await settings.saveLiveWords("live", "after")).toEqual({ ok: true, message: "Saved." });
    expect((await actions.startRecording(about, 2, true)).ok).toBe(true);
    expect(follow).not.toHaveBeenCalled();

    expect(await settings.saveLiveWords("live", "live")).toEqual({ ok: true, message: "Saved." });
    expect((await actions.startRecording(about, 2, true)).ok).toBe(true);
    expect(follow).toHaveBeenCalledTimes(1);
  });
});
