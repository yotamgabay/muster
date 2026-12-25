"use server";
import { revalidatePath } from "next/cache";
import { isDay } from "@/lib/dates";
import { getMode, getSettings, listMembers, saveSettings } from "@/lib/db";
import { localModels } from "@/lib/meetings/ollama";
import * as store from "@/lib/meetings/store";
import { summarise } from "@/lib/meetings/summary";
import { MEETING_KINDS, type MeetingKind, POINT_KINDS, type PointKind, type Transcript } from "@/lib/types";

export type Result = { ok: boolean; message: string };
const fail = (message: string): Result => ({ ok: false, message });
const done = (message = ""): Result => {
  revalidatePath("/", "layout");
  return { ok: true, message };
};
const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim().length <= max ? v.trim() : "");
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isTime = (v: unknown): v is number => typeof v === "number" && v >= 0 && v < 360_000;
const GONE = "That meeting no longer exists.";

/** The browser reads the file, but its result is checked again here. */
function checked(t: unknown): Transcript | null {
  if (!isObj(t) || !Array.isArray(t.voices) || !Array.isArray(t.lines)) return null;
  const { voices, lines } = t;
  if (!voices.length || voices.length > 60 || !voices.every((v) => typeof v === "string" && v.length <= 80))
    return null;
  if (!lines.length || lines.length > 20_000 || !isTime(t.seconds)) return null;
  const good = lines.every(
    (l) =>
      isObj(l) &&
      Number.isInteger(l.voice) &&
      (l.voice as number) >= 0 &&
      (l.voice as number) < voices.length &&
      (l.at === null || isTime(l.at)) &&
      typeof l.text === "string" &&
      l.text.length > 0,
  );
  return good ? { voices, lines, seconds: Math.round(t.seconds) } : null;
}

export async function importMeeting(
  about: { title: string; day: string; kind: string },
  transcript: unknown,
): Promise<Result & { id?: number }> {
  const title = clean(about?.title, 120);
  if (!title) return fail("Give the meeting a name of up to 120 characters.");
  if (!isDay(about.day)) return fail("Choose the day of the meeting.");
  if (!MEETING_KINDS.includes(about.kind as MeetingKind)) return fail("Choose what kind of meeting it was.");
  const t = checked(transcript);
  if (!t) return fail("Muster could not read that transcript.");
  const id = store.addMeeting({ title, day: about.day, kind: about.kind as MeetingKind }, t);
  return { ...done(), id };
}

export async function removeMeeting(id: unknown): Promise<Result> {
  if (!isId(id)) return fail(GONE);
  store.deleteMeeting(id);
  return done();
}

/** `memberId` for someone on the team, else a typed `name`. An empty name clears it. */
export async function setVoice(voiceId: unknown, memberId: unknown, name: unknown): Promise<Result> {
  if (!isId(voiceId)) return fail("That voice no longer exists.");
  if (memberId === null) {
    if (typeof name !== "string" || name.trim().length > 80) return fail("Use a name of up to 80 characters.");
    store.nameVoice(voiceId, { name: name.trim() });
    return done();
  }
  const member = listMembers().find((m) => m.id === memberId);
  if (!member) return fail("That person is no longer on the team.");
  store.nameVoice(voiceId, { member });
  return done();
}

export async function createPoint(meetingId: unknown, kind: unknown, text: unknown): Promise<Result> {
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  if (!POINT_KINDS.includes(kind as PointKind)) return fail("Choose where to add it.");
  const words = clean(text, 400);
  if (!words) return fail("Write up to 400 characters.");
  store.addPoint(meetingId, kind as PointKind, words);
  return done();
}
export async function tickPoint(id: unknown, ticked: unknown): Promise<Result> {
  if (!isId(id) || typeof ticked !== "boolean") return fail("That no longer exists.");
  store.setPointDone(id, ticked);
  return done();
}
export async function removePoint(id: unknown): Promise<Result> {
  if (!isId(id)) return fail("That no longer exists.");
  store.deletePoint(id);
  return done();
}

export async function startSummary(id: unknown, model: unknown, fresh: unknown): Promise<Result> {
  const meeting = isId(id) ? store.getMeeting(id) : null;
  if (!meeting) return fail(GONE);
  if (store.runningJob() !== null) return fail("Another summary is still running. Try again when it is finished.");
  const models = await localModels();
  if (!models) return fail("Ollama is not running on this computer.");
  if (typeof model !== "string" || !models.includes(model)) return fail("Choose a model that is installed.");
  if (store.runningJob() !== null) return fail("Another summary is still running. Try again when it is finished.");
  if (getSettings().summaryModel !== model) saveSettings({ summaryModel: model });
  const members = listMembers();
  const names = new Map(store.listVoices(meeting.id).map((v) => [v.id, store.voiceName(v, members)]));
  const lines = store.listLines(meeting.id).map((l) => ({ ...l, who: names.get(l.voiceId) ?? "" }));
  void summarise({ meetingId: meeting.id, kind: meeting.kind, model, lines }, fresh === true);
  return done();
}
/** What is finished so far is kept, so it can go on later. */
export async function stopSummary(id: unknown): Promise<Result> {
  if (!isId(id)) return fail(GONE);
  store.failJob(getMode(), id, "Stopped.");
  return done();
}
