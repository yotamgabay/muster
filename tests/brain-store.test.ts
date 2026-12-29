import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "muster-brain-store-"));
let db: typeof import("@/lib/db");
let meetings: typeof import("@/lib/meetings/store");
let brain: typeof import("@/lib/brain/store");
let actions: typeof import("@/app/knowledge/actions");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  meetings = await import("@/lib/meetings/store");
  brain = await import("@/lib/brain/store");
  actions = await import("@/app/knowledge/actions");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };
const transcript = { voices: ["S1"], lines: [{ voice: 0, at: 7, text: "We ship on Thursday." }], seconds: 10 };

/** A meeting with one proposed note from its only voice. */
function proposed(text = "Ship on Thursday") {
  const meetingId = meetings.addMeeting(about, transcript);
  const voiceId = meetings.listVoices(meetingId)[0]?.id ?? 0;
  const line = brain.listLines("live", meetingId)[0]?.n ?? null;
  brain.replaceProposed("live", meetingId, [
    { kind: "decision", text, line, quote: "We ship on Thursday.", at: 7, replaces: null },
  ]);
  const card = brain.listCards("live").find((c) => c.meetingId === meetingId);
  if (!card) throw new Error("no card");
  return { meetingId, voiceId, id: card.id };
}
const who = (id: number) => brain.listCards("live").find((c) => c.id === id)?.who;

describe("the speaker", () => {
  it("is unknown until the voice has a confirmed name", () => {
    const { voiceId, id } = proposed();
    expect(who(id)).toBe("");
    db.db().prepare("UPDATE voice SET name='Ana', suggested=1 WHERE id=?").run(voiceId);
    expect(who(id)).toBe("");
    meetings.confirmVoice(voiceId);
    expect(who(id)).toBe("Ana");
  });

  it("shows the new name when the line is moved to another named voice", () => {
    const meetingId = meetings.addMeeting(about, {
      voices: ["S1", "S2"],
      lines: [
        { voice: 0, at: 7, text: "We ship on Thursday." },
        { voice: 1, at: 9, text: "Agreed." },
      ],
      seconds: 10,
    });
    const [first, second] = meetings.listVoices(meetingId);
    if (!first || !second) throw new Error("no voices");
    meetings.nameVoice(second.id, { name: "Bo" });
    const line = brain.listLines("live", meetingId)[0]?.n ?? null;
    brain.replaceProposed("live", meetingId, [
      { kind: "decision", text: "Ship on Thursday", line, quote: "We ship on Thursday.", at: 7, replaces: null },
    ]);
    const id = brain.listCards("live").find((c) => c.meetingId === meetingId)?.id ?? 0;
    expect(who(id)).toBe("");
    expect(meetings.moveLines(meetingId, line ?? 0, line ?? 0, second.id)).toBe(true);
    expect(who(id)).toBe("Bo");
  });

  it("shows the new name when the line's voice is merged into a named one", () => {
    const meetingId = meetings.addMeeting(about, {
      voices: ["S1", "S2"],
      lines: [
        { voice: 0, at: 7, text: "We ship on Thursday." },
        { voice: 1, at: 9, text: "Agreed." },
      ],
      seconds: 10,
    });
    const [first, second] = meetings.listVoices(meetingId);
    if (!first || !second) throw new Error("no voices");
    meetings.nameVoice(second.id, { name: "Bo" });
    const line = brain.listLines("live", meetingId)[0]?.n ?? null;
    brain.replaceProposed("live", meetingId, [
      { kind: "decision", text: "Ship on Thursday", line, quote: "We ship on Thursday.", at: 7, replaces: null },
    ]);
    const id = brain.listCards("live").find((c) => c.meetingId === meetingId)?.id ?? 0;
    expect(who(id)).toBe("");
    expect(meetings.mergeVoices(first.id, second.id)).toBe(true);
    expect(who(id)).toBe("Bo");
  });

  it("follows the voice after a text edit, and is frozen on approval", async () => {
    const { voiceId, id } = proposed();
    expect(await actions.editNote(id, { text: "Ship Thursdays", speaker: "", dropReplaces: false })).toEqual({
      ok: true,
    });
    meetings.nameVoice(voiceId, { name: "Bo" });
    expect(who(id)).toBe("Bo");
    expect(await actions.approveNote(id)).toEqual({ ok: true });
    meetings.nameVoice(voiceId, { name: "Cy" });
    expect(brain.getNote("live", id)).toMatchObject({ speaker: "Bo", status: "approved" });
  });
});

describe("approval", () => {
  it("refuses forbidden text and speakers", async () => {
    const { id } = proposed();
    const bad = { text: "Her salary goes up", speaker: "", dropReplaces: false };
    expect(await actions.editNote(id, bad)).toMatchObject({ ok: false });
    expect(await actions.editNote(id, { ...bad, text: "Fine", speaker: "sick" })).toMatchObject({ ok: false });
    expect(brain.getNote("live", id)?.text).toBe("Ship on Thursday");
  });

  it("works on waiting notes only, and on real data only", async () => {
    const { id } = proposed();
    db.setMode("demo");
    expect(await actions.approveNote(id)).toMatchObject({ ok: false });
    db.setMode("live");
    expect(await actions.dismissNote(id)).toEqual({ ok: true });
    expect(await actions.approveNote(id)).toMatchObject({ ok: false });
    expect(brain.unpushed("live").map((n) => n.id)).not.toContain(id);
  });
});

describe("rows", () => {
  it("replaces waiting notes and keeps the decided ones", async () => {
    const { meetingId, id } = proposed("First");
    await actions.approveNote(id);
    brain.replaceProposed("live", meetingId, [
      { kind: "fact", text: "Second", line: null, quote: "q", at: null, replaces: null },
    ]);
    brain.replaceProposed("live", meetingId, [
      { kind: "fact", text: "Third", line: null, quote: "q", at: null, replaces: null },
    ]);
    expect(brain.countProposed("live", meetingId)).toBe(1);
    expect(brain.decidedTexts("live", meetingId)).toEqual(["First"]);
  });

  it("deletes waiting notes with their meeting, and keeps approved ones", async () => {
    const kept = proposed("Kept");
    await actions.approveNote(kept.id);
    const gone = proposed("Gone");
    brain.saveRun("live", gone.meetingId, "litellm:m", "Failed");
    meetings.deleteMeeting(kept.meetingId);
    meetings.deleteMeeting(gone.meetingId);
    expect(brain.getNote("live", kept.id)).not.toBeNull();
    expect(brain.getNote("live", gone.id)).toBeNull();
    expect(brain.getRun("live", gone.meetingId)).toBeNull();
  });

  it("counts nothing for a meeting that became a 1:1", () => {
    const { meetingId } = proposed();
    meetings.editMeeting(meetingId, "1:1", "oneonone");
    expect(brain.countProposed("live", meetingId)).toBe(0);
    expect(brain.listCards("live").some((c) => c.meetingId === meetingId)).toBe(false);
  });
});
