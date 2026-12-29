"use server";
import { revalidatePath } from "next/cache";
import { forbidden } from "@/lib/brain/gate";
import * as brain from "@/lib/brain/store";
import { getMode } from "@/lib/db";
import { deleteNote } from "@/lib/knowledge/store";

type Result = { ok: boolean; message?: string };
const REFUSED = "A note cannot hold pay, sick days or passwords.";
const GONE = "That note is no longer waiting.";

/** A waiting brain note on real data, or null. */
function waiting(id: unknown) {
  if (getMode() !== "live" || !Number.isInteger(id) || (id as number) < 1) return null;
  const n = brain.getNote("live", id as number);
  if (n?.status !== "proposed" || brain.meetingInfo("live", n.meetingId)?.kind === "oneonone") return null;
  return n;
}
const changed = (ok: boolean): Result => {
  if (ok) revalidatePath("/", "layout");
  return ok ? { ok } : { ok, message: GONE };
};

export async function approveNote(id: number): Promise<Result> {
  const n = waiting(id);
  if (!n) return { ok: false, message: GONE };
  const speaker = brain.shownSpeaker("live", n);
  if (forbidden(n.text, speaker, n.quote, n.meeting)) return { ok: false, message: REFUSED };
  return changed(brain.approve("live", n.id, speaker));
}

export async function editNote(
  id: number,
  patch: { text: string; speaker: string; dropReplaces: boolean },
): Promise<Result> {
  const n = waiting(id);
  if (!n) return { ok: false, message: GONE };
  if (typeof patch?.text !== "string" || typeof patch.speaker !== "string") return { ok: false };
  const text = patch.text.replace(/\s+/g, " ").trim();
  const speaker = patch.speaker.replace(/\s+/g, " ").trim();
  if (!text || text.length > 400 || speaker.length > 100)
    return { ok: false, message: "Write the note in up to 400 characters." };
  if (forbidden(text, speaker)) return { ok: false, message: REFUSED };
  return changed(
    brain.edit("live", n.id, {
      text,
      // An untouched speaker keeps following the voice, so a later confirmation still counts.
      speaker: speaker === brain.shownSpeaker("live", n) ? n.speaker : speaker,
      replaces: patch.dropReplaces === true ? null : n.replaces,
    }),
  );
}

export async function dismissNote(id: number): Promise<Result> {
  const n = waiting(id);
  return n ? changed(brain.dismiss("live", n.id)) : { ok: false, message: GONE };
}

/** Deletes one kept note. False when it is already gone. */
export async function removeNote(id: number): Promise<{ ok: boolean }> {
  if (!Number.isInteger(id) || id < 1) return { ok: false };
  const ok = deleteNote(id);
  if (ok) revalidatePath("/", "layout");
  return { ok };
}
