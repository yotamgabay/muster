"use server";
import { revalidatePath } from "next/cache";
import { isDay } from "@/lib/dates";
import { getMode, getSettings, listMembers, saveSettings } from "@/lib/db";
import { listModels } from "@/lib/meetings/models";
import { deleteSound, follow, RECORDED, soundBytes, stopTranscribing, transcribe } from "@/lib/meetings/recording";
import * as store from "@/lib/meetings/store";
import { CORRECTED, summarise } from "@/lib/meetings/summary";
import {
  MEETING_KINDS,
  type MeetingKind,
  type Member,
  POINT_KINDS,
  type PointKind,
  type Transcript,
} from "@/lib/types";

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
const KINDLESS = "Choose what kind of meeting it was.";
const NAMELESS = "Give the meeting a name of up to 120 characters.";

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

interface About {
  title: string;
  day: string;
  kind: MeetingKind;
}
/** A string says what is wrong. */
function checkAbout(about: unknown): About | string {
  if (getMode() === "demo") return "This is the sample team. Switch to your own data in Settings to add meetings.";
  const a = isObj(about) ? about : {};
  const title = clean(a.title, 120);
  if (!title) return NAMELESS;
  if (!isDay(a.day)) return "Choose the day of the meeting.";
  const kind = MEETING_KINDS.find((k) => k === a.kind);
  return kind ? { title, day: a.day, kind } : KINDLESS;
}
export type Added = Result & { id?: number };

export async function importMeeting(about: unknown, transcript: unknown): Promise<Added> {
  const a = checkAbout(about);
  if (typeof a === "string") return fail(a);
  const t = checked(transcript);
  if (!t) return fail("Muster could not read that transcript.");
  return { ...done(), id: store.addMeeting(a, t) };
}

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 30;

/** Makes the meeting that the sound is then sent to, piece by piece; see api/sound. */
export async function startRecording(about: unknown, people: unknown, listen: unknown = false): Promise<Added> {
  // Set by POST /api/update just before Muster exits to restart; a recording started now would be cut off.
  if ((globalThis as { musterRestarting?: boolean }).musterRestarting)
    return fail("Muster is restarting for an update. Start the recording when it is back.");
  const a = checkAbout(about);
  if (typeof a === "string") return fail(a);
  if (!isCount(people)) return fail("Choose how many people spoke.");
  const id = store.addRecording(a, people);
  deleteSound(id); // left over from a deleted meeting with the same number
  if (listen === true && !store.transcribing()) follow(id, people);
  return { ...done(), id };
}
/** Also used to finish a recording whose browser went away, and to try again. */
export async function startTranscript(id: unknown, people: unknown): Promise<Result> {
  const rec = isId(id) ? store.getRecording(id, RECORDED) : null;
  if (!rec) return fail(GONE);
  if (!isCount(people)) return fail("Choose how many people spoke.");
  if (rec.state === "working") return done();
  if (!soundBytes(rec.meetingId, RECORDED)) {
    stopTranscribing(rec.meetingId, RECORDED);
    return fail("Nothing was recorded.");
  }
  if (store.transcribing(RECORDED)) {
    store.setRecording(RECORDED, rec.meetingId, { state: "saved", people });
    revalidatePath("/", "layout");
    return fail("Another recording is being transcribed. Start this one when that is finished.");
  }
  void transcribe(rec.meetingId, people, RECORDED);
  return done();
}
export async function stopTranscript(id: unknown): Promise<Result> {
  if (!isId(id)) return fail(GONE);
  stopTranscribing(id);
  return done();
}
/** The transcript stays. */
export async function removeSound(id: unknown): Promise<Result> {
  if (!isId(id) || store.getRecording(id)?.state === "working") return fail("Wait until the transcript is finished.");
  deleteSound(id);
  return done();
}

export async function editMeeting(id: unknown, title: unknown, kind: unknown): Promise<Result> {
  if (!isId(id) || !store.getMeeting(id)) return fail(GONE);
  const words = clean(title, 120);
  if (!words) return fail(NAMELESS);
  const known = MEETING_KINDS.find((k) => k === kind);
  if (!known) return fail(KINDLESS);
  store.editMeeting(id, words, known);
  return done("Saved.");
}
export async function removeMeeting(id: unknown): Promise<Result> {
  if (!isId(id)) return fail(GONE);
  stopTranscribing(id);
  store.deleteMeeting(id);
  deleteSound(id);
  return done();
}

/** `memberId` for someone on the team, else a typed `name`. An empty name clears it. */
export async function setVoice(voiceId: unknown, memberId: unknown, name: unknown): Promise<Result> {
  if (!isId(voiceId)) return fail("That voice no longer exists.");
  if (memberId === null) {
    if (typeof name !== "string" || name.trim().length > 80) return fail("Use a name of up to 80 characters.");
    return store.nameVoice(voiceId, { name: name.trim() }) ? done() : fail("That voice no longer exists.");
  }
  const member = listMembers().find((m) => m.id === memberId);
  if (!member) return fail("That person is no longer on the team.");
  return store.nameVoice(voiceId, { member }) ? done() : fail("That voice no longer exists.");
}

/**
 * A task can be given to one of the meeting's voices, or to an active team member; nothing else can.
 * Other kinds of point have no owner.
 */
export async function createPoint(
  meetingId: unknown,
  kind: unknown,
  text: unknown,
  voiceId: unknown = null,
  memberId: unknown = null,
): Promise<Result> {
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  if (!POINT_KINDS.includes(kind as PointKind)) return fail("Choose where to add it.");
  const words = clean(text, 400);
  if (!words) return fail("Write up to 400 characters.");
  const todo = kind === "todo";
  const owned = todo && voiceId !== null;
  if (owned && !store.listVoices(meetingId).some((v) => v.id === voiceId)) return fail("That voice no longer exists.");
  let member: Member | null = null;
  if (todo && !owned && memberId !== null) {
    member = listMembers().find((m) => m.id === memberId && m.active) ?? null;
    if (!member) return fail("That person is no longer on the team.");
  }
  store.addPoint(meetingId, kind as PointKind, words, owned ? (voiceId as number) : null, member);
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
  const { models, problem } = await listModels();
  if (typeof model !== "string" || !models.some((m) => m.id === model))
    return fail(problem || "That model is not available now. Choose another one.");
  if (store.runningJob() !== null) return fail("Another summary is still running. Try again when it is finished.");
  if (getSettings().summaryModel !== model) saveSettings({ summaryModel: model });
  const members = listMembers();
  const names = new Map(store.listVoices(meeting.id).map((v) => [v.id, store.voiceName(v, members)]));
  const lines = store.listLines(meeting.id).map((l) => ({ ...l, who: names.get(l.voiceId) ?? "" }));
  if (!lines.length) return fail("There is no transcript to summarise yet.");
  const rec = store.getRecording(meeting.id);
  const fix = rec !== null && rec.stage !== CORRECTED;
  void summarise({ meetingId: meeting.id, kind: meeting.kind, model, lines, fix }, fresh === true);
  return done();
}
/** What is finished so far is kept, so it can go on later. */
export async function stopSummary(id: unknown): Promise<Result> {
  if (!isId(id)) return fail(GONE);
  store.failJob(getMode(), id, "Stopped.");
  return done();
}
