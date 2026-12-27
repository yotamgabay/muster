import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-voice-fix-"));
let store: typeof import("@/lib/meetings/store");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  store = await import("@/lib/meetings/store");
  // A new data folder starts on the sample data, and the notes below are saved to the real one.
  (await import("@/lib/db")).setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const transcript = {
  voices: ["Speaker 1", "Speaker 2"],
  lines: [
    { voice: 0, at: 0, text: "first" },
    { voice: 1, at: 5, text: "second" },
  ],
  seconds: 10,
};

describe("naming a voice after a stopped summary", () => {
  it("drops the notes of the old names and keeps the word corrections", () => {
    const id = store.addMeeting({ title: "Retro", day: "2026-01-05", kind: "retro" }, transcript);
    const [, second] = store.listVoices(id);
    const note = JSON.stringify({ todos: [{ text: "Write docs", who: "Speaker 2", line: 2 }] });
    store.savePart("live", id, 1, note);
    store.savePart("live", id, store.FIX_FROM + 1, JSON.stringify({ to: 2, value: null }));
    expect(store.nameVoice(second!.id, { name: "Noor" })).toBe(true);
    expect([...store.savedParts("live", id).keys()]).toEqual([store.FIX_FROM + 1]);
    expect(store.nameVoice(999_999, { name: "Nobody" })).toBe(false);
    store.deleteMeeting(id);
  });
});
