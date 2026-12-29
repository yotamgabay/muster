"use server";
import { revalidatePath } from "next/cache";
import { isDay } from "@/lib/dates";
import { getMode, getSettings, listMembers, saveSettings } from "@/lib/db";
import { leadOf } from "@/lib/meetings/mine";
import { deleteSound, follow, RECORDED, soundBytes, stopTranscribing, transcribe } from "@/lib/meetings/recording";
import * as store from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { foldName, tidyName } from "@/lib/names";
import {
  MEETING_KINDS,
  type MeetingKind,
  type Member,
  POINT_KINDS,
  type PointKind,
  type Transcript,
} from "@/lib/types";
import { findWhen } from "@/lib/when";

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
const STALE = "Troop now shows other data than this page. Reload the page.";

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
  withId?: number | null;
  withName?: string;
}
/** A string says what is wrong. A 1:1 needs an active team member; its name is kept with the meeting. */
function checkAbout(about: unknown): About | string {
  if (getMode() === "demo") return "This is the sample team. Switch to your own data in Settings to add meetings.";
  const a = isObj(about) ? about : {};
  const title = clean(a.title, 120);
  if (!title) return NAMELESS;
  if (!isDay(a.day)) return "Choose the day of the meeting.";
  const kind = MEETING_KINDS.find((k) => k === a.kind);
  if (!kind) return KINDLESS;
  if (kind !== "oneonone") return { title, day: a.day, kind };
  const members = listMembers();
  const member = members.find((m) => m.id === a.withId && m.active);
  if (!member) return "Choose who the 1:1 is with.";
  return { title, day: a.day, kind, withId: member.id, withName: memberName(member, members) };
}
export type Added = Result & { id?: number };

export async function importMeeting(about: unknown, transcript: unknown): Promise<Added> {
  const a = checkAbout(about);
  if (typeof a === "string") return fail(a);
  const t = checked(transcript);
  if (!t) return fail("Troop could not read that transcript.");
  return { ...done(), id: store.addMeeting(a, t) };
}

const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 30;

/** Makes the meeting that the sound is then sent to, piece by piece; see api/sound. */
export async function startRecording(about: unknown, people: unknown, listen: unknown = false): Promise<Added> {
  // Set by POST /api/update just before Troop exits to restart; a recording started now would be cut off.
  if ((globalThis as { musterRestarting?: boolean }).musterRestarting)
    return fail("Troop is restarting for an update. Start the recording when it is back.");
  const a = checkAbout(about);
  if (typeof a === "string") return fail(a);
  if (!isCount(people)) return fail("Choose how many people spoke.");
  // Only a live recording asks Troop to listen; a sound file brought in does not, and gets no time.
  const id = store.addRecording(a, people, listen === true);
  deleteSound(id); // clears any sound file already under this number
  if (listen === true && !store.transcribing() && getSettings().liveWords !== "after") follow(id, people);
  return { ...done(), id };
}
// Neither of the next two may call revalidatePath: a refresh during a recording can end it.

/** A moment of a recording the lead marked, `at` seconds into it. */
export async function addMark(id: unknown, at: unknown): Promise<Result> {
  if (!isId(id) || !store.getRecording(id, RECORDED)) return fail(GONE);
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0) return fail("That is not a time in the recording.");
  store.addMark(id, at, RECORDED);
  return { ok: true, message: "" };
}
/** "Stop and summarize": the meeting's page starts the summary once the transcript is there. */
export async function askSummary(id: unknown): Promise<Result> {
  if (!isId(id) || !store.getRecording(id, RECORDED)) return fail(GONE);
  store.setSummarise(id, true, RECORDED);
  return { ok: true, message: "" };
}
/** The meeting's page takes the request up, once. */
export async function clearSummaryAsk(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id)) return fail(GONE);
  store.setSummarise(id, false);
  return { ok: true, message: "" };
}

/** Also used to finish a recording whose browser went away, and to try again. */
/** `from` is sent by a meeting page; the recorder, which is the recording on screen, leaves it out. */
export async function startTranscript(id: unknown, people: unknown, from: unknown = null): Promise<Result> {
  if (from !== null && from !== getMode()) return fail(STALE);
  const rec = isId(id) ? store.getRecording(id, RECORDED) : null;
  if (!rec) return fail(GONE);
  if (!isCount(people)) return fail("Choose how many people spoke.");
  if (rec.state === "working") return done();
  if (store.stillRunning(RECORDED, rec.meetingId))
    return fail("A summary of this meeting is being written. Wait until it is finished, or stop it first.");
  if (!soundBytes(rec.meetingId, RECORDED)) {
    stopTranscribing(rec.meetingId, RECORDED);
    return fail("Nothing was recorded.");
  }
  if (store.transcribing(RECORDED)) {
    if (rec.state === "recording") store.setRecording(RECORDED, rec.meetingId, { state: "saved", people });
    revalidatePath("/", "layout");
    return fail("Another recording is being transcribed. Start this one when that is finished.");
  }
  void transcribe(rec.meetingId, people, RECORDED);
  return done();
}
export async function stopTranscript(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id)) return fail(GONE);
  stopTranscribing(id);
  return done();
}
/** The transcript stays. */
export async function removeSound(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id) || store.getRecording(id)?.state === "working") return fail("Wait until the transcript is finished.");
  deleteSound(id);
  return done();
}

/**
 * `withId` is the team member a 1:1 is with. A 1:1 that already has a person keeps that person when `withId` is the
 * same or empty, so an inactive or deleted member is not lost by saving the title.
 */
export async function editMeeting(
  id: unknown,
  title: unknown,
  kind: unknown,
  from: unknown,
  withId: unknown = null,
): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id)) return fail(GONE);
  const current = store.getMeeting(id);
  if (!current) return fail(GONE);
  const words = clean(title, 120);
  if (!words) return fail(NAMELESS);
  const known = MEETING_KINDS.find((k) => k === kind);
  if (!known) return fail(KINDLESS);
  if (current.kind !== known && store.stillRunning(getMode(), id))
    return fail("A summary of this meeting is being written. Change the kind when it is finished, or stop it first.");
  let person: { id: number | null; name: string } | null = null;
  if (known === "oneonone") {
    const members = listMembers();
    const member = members.find((m) => m.id === withId && m.active);
    const kept = current.kind === "oneonone" && (withId === null || withId === current.withId);
    if (member) person = { id: member.id, name: memberName(member, members) };
    else if (kept) person = { id: current.withId ?? null, name: current.withName ?? "" };
    else return fail("Choose who the 1:1 is with.");
  }
  store.editMeeting(id, words, known, person);
  return done("Saved.");
}
export async function removeMeeting(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id) || !store.getMeeting(id)) return fail(GONE);
  stopTranscribing(id);
  store.deleteMeeting(id);
  deleteSound(id);
  return done();
}

/** `memberId` for someone on the team, else a typed `name`. An empty name clears it. */
export async function setVoice(
  voiceId: unknown,
  memberId: unknown,
  name: unknown,
  from: unknown,
  guestId: unknown = null,
): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(voiceId)) return fail("That voice no longer exists.");
  if (store.writingVoice(voiceId)) return fail("The transcript is being written. Name the voices when it is done.");
  if (memberId === null) {
    if (typeof name !== "string" || name.trim().length > 80) return fail("Use a name of up to 80 characters.");
    // A guest picked from the list is sent with its id; the name alone cannot tell it from a typed one.
    if (guestId !== null && !store.listGuests().some((g) => g.id === guestId && g.name === name.trim()))
      return fail("That guest was renamed or removed. Reload the page.");
    return store.nameVoice(voiceId, { name: name.trim(), guestId: isId(guestId) ? guestId : undefined })
      ? done()
      : fail("That voice no longer exists.");
  }
  const member = listMembers().find((m) => m.id === memberId);
  if (!member) return fail("That person is no longer on the team.");
  return store.nameVoice(voiceId, { member }) ? done() : fail("That voice no longer exists.");
}

/** Why the voices of this meeting cannot change now: a summary holds their ids. "" when they can. */
function busyWhy(meetingId: number): string {
  if (store.getRecording(meetingId)?.state === "working")
    return "The transcript is being written. Change the lines when it is done.";
  if (store.stillRunning(getMode(), meetingId))
    return "A summary of this meeting is being written. Change the lines when it is finished, or stop it first.";
  return "";
}

/** Lines `first` to `last` of the meeting go to one of its voices, or to a new voice when `voiceId` is null. */
export async function moveLines(
  meetingId: unknown,
  first: unknown,
  last: unknown,
  voiceId: unknown,
  from: unknown,
): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  if (!isId(first) || !isId(last) || first > last) return fail("Choose the lines to change.");
  if (voiceId !== null && !isId(voiceId)) return fail("That voice no longer exists.");
  const why = busyWhy(meetingId);
  if (why) return fail(why);
  return store.moveLines(meetingId, first, last, voiceId) ? done() : fail("Those lines or that voice no longer exist.");
}

/** The lead's words for one line. The first words are kept; see store.fixLine. */
export async function saveLine(meetingId: unknown, n: unknown, text: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  if (!isId(n)) return fail("That line no longer exists.");
  const why = busyWhy(meetingId);
  if (why) return fail(why);
  const words = clean(text, 10_000);
  if (!words) return fail("Write up to 10,000 characters.");
  return store.fixLine(meetingId, n, words) ? done() : fail("That line no longer exists.");
}

/** A task the lead adds from a line. It is the speaker's only when their name is confirmed. */
export async function addTaskFromLine(meetingId: unknown, n: unknown, title: unknown, from: unknown): Promise<Added> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  const line = store.listLines(meetingId).find((l) => l.n === n);
  if (!line) return fail("That line no longer exists.");
  if (store.getRecording(meetingId)?.state === "working")
    return fail("The transcript is being written. Add the task when it is done.");
  const words = clean(title, 400);
  if (!words) return fail("Write up to 400 characters.");
  const voice = store.listVoices(meetingId).find((v) => v.id === line.voiceId);
  const owner = voice && !voice.suggested && (voice.memberId !== null || voice.name) ? voice.id : null;
  const id = store.addPoint(meetingId, "todo", words, owner, null, null, line.n);
  return { ...done(), id };
}

/** Every line and task of one voice goes to another voice of the same meeting. The other voice keeps its name. */
export async function mergeVoices(fromId: unknown, intoId: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(fromId) || !isId(intoId) || fromId === intoId) return fail("Choose another voice to merge with.");
  const meetingId = store.meetingOfVoice(fromId);
  if (meetingId === null || store.meetingOfVoice(intoId) !== meetingId) return fail("That voice no longer exists.");
  const why = busyWhy(meetingId);
  if (why) return fail(why);
  return store.mergeVoices(fromId, intoId) ? done() : fail("That voice no longer exists.");
}

/** The lead agrees with a name Troop suggested from the voice. The name stays; see store.confirmVoice. */
export async function confirmVoice(voiceId: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(voiceId)) return fail("That voice no longer exists.");
  if (store.writingVoice(voiceId)) return fail("The transcript is being written. Name the voices when it is done.");
  return store.confirmVoice(voiceId) ? done() : fail("That suggestion is no longer there. Reload the page.");
}
/** The lead does not agree with a name Troop suggested. A name confirmed or typed since the page was drawn stays. */
export async function removeSuggestion(voiceId: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(voiceId)) return fail("That voice no longer exists.");
  if (store.writingVoice(voiceId)) return fail("The transcript is being written. Name the voices when it is done.");
  return store.nameVoice(voiceId, { name: "" }, true)
    ? done()
    : fail("That suggestion is no longer there. Reload the page.");
}

/**
 * A task can be given to one of the meeting's voices, an active team member or a guest; nothing else can.
 * Other kinds of point have no owner.
 */
export async function createPoint(
  meetingId: unknown,
  kind: unknown,
  text: unknown,
  voiceId: unknown = null,
  memberId: unknown = null,
  from: unknown,
  guestId: unknown = null,
): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  if (!POINT_KINDS.includes(kind as PointKind)) return fail("Choose where to add it.");
  const words = clean(text, 400);
  if (!words) return fail("Write up to 400 characters.");
  const todo = kind === "todo";
  const owned = todo && voiceId !== null;
  if (owned && !store.listVoices(meetingId).some((v) => v.id === voiceId)) return fail("That voice no longer exists.");
  if (owned && store.writingVoice(voiceId as number))
    return fail("The transcript is being written. Give the task to a voice when it is done.");
  let member: Member | null = null;
  if (todo && !owned && memberId !== null) {
    member = listMembers().find((m) => m.id === memberId && m.active) ?? null;
    if (!member) return fail("That person is no longer on the team.");
  }
  let guest: { name: string } | null = null;
  if (todo && !owned && !member && guestId !== null) {
    guest = store.listGuests().find((g) => g.id === guestId) ?? null;
    if (!guest) return fail("That guest is no longer in the list.");
  }
  store.addPoint(meetingId, kind as PointKind, words, owned ? (voiceId as number) : null, member, guest);
  return done();
}
export async function tickPoint(id: unknown, ticked: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id) || typeof ticked !== "boolean") return fail("That no longer exists.");
  return store.setPointDone(id, ticked) ? done() : fail("That point no longer exists.");
}
export async function removePoint(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id)) return fail("That no longer exists.");
  return store.deletePoint(id) ? done() : fail("That point no longer exists.");
}
/** The lead's claim on a task: true = mine, false = not mine. */
export async function claimPoint(id: unknown, mine: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id) || typeof mine !== "boolean") return fail("That no longer exists.");
  return store.claimPoint(id, mine) ? done() : fail("That point no longer exists.");
}
const NO_POINT = "That point no longer exists.";
const NO_OWNER = "Choose who does it first.";

export async function checkTask(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id)) return fail(NO_POINT);
  const point = store.pointById(id);
  if (!store.setPointState(id, "checked")) return fail(NO_OWNER);
  // A checked task shows no day the words name, so the day is kept now, once the check has gone through.
  if (point?.kind === "todo" && !point.due && !point.original) {
    const day = findWhen(point.text, store.getMeeting(point.meetingId)?.day ?? "").day;
    if (day) store.editPoint(id, { due: day });
  }
  return done();
}
export async function uncheckTask(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id)) return fail(NO_POINT);
  return store.setPointState(id, "suggested") ? done() : fail(NO_POINT);
}

/**
 * Who `who` names for a task: `m<memberId>`, `g<guestId>`, `v<voiceId>` for a confirmed voice of the meeting, "me" for
 * the lead, or "keep" for the owner it has. Null when it names nobody.
 */
function ownerOf(who: string, meetingId: number) {
  const id = Number(who.slice(1));
  if (who === "me") {
    const me = leadOf(getSettings().me, listMembers());
    return me ? { voiceId: null, memberId: me.memberId, owner: me.name } : null;
  }
  if (who.startsWith("m")) {
    const member = listMembers().find((m) => m.id === id);
    return member ? { voiceId: null, memberId: member.id, owner: member.name } : null;
  }
  if (who.startsWith("g")) {
    const guest = store.listGuests().find((g) => g.id === id);
    return guest ? { voiceId: null, memberId: null, owner: guest.name } : null;
  }
  const voice = store.listVoices(meetingId).find((v) => v.id === id);
  if (!who.startsWith("v") || !voice || voice.suggested || (voice.memberId === null && !voice.name)) return null;
  return { voiceId: voice.id, memberId: null, owner: "" };
}

/** The lead's words, owner and day for a task, which is then checked. */
export async function saveTask(id: unknown, text: unknown, who: unknown, due: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  const point = isId(id) ? store.pointById(id) : null;
  if (point?.kind !== "todo") return fail(NO_POINT);
  const words = clean(text, 400);
  if (!words) return fail("Write up to 400 characters.");
  if (due !== null && !isDay(due)) return fail("Choose a date, or none.");
  if (typeof who !== "string") return fail(NO_OWNER);
  const owner = who === "keep" ? undefined : ownerOf(who, point.meetingId);
  if (owner === null) return fail(NO_OWNER);
  if (!store.editPoint(point.id, { text: words, due, who: owner })) return fail(NO_POINT);
  // The lead naming themselves takes back an earlier "Not mine".
  if (who === "me") store.claimPoint(point.id, true);
  return store.setPointState(point.id, "checked") ? done() : fail(NO_OWNER);
}

export async function dismissPoint(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id)) return fail(NO_POINT);
  return store.setPointState(id, "dismissed") ? done() : fail(NO_POINT);
}
export async function restorePoints(meetingId: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  store.restorePoints(meetingId);
  return done();
}
export async function saveSummary(meetingId: unknown, text: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(meetingId)) return fail(GONE);
  const words = clean(text, 10_000);
  if (!words) return fail("Write up to 10,000 characters.");
  return store.editSummary(meetingId, words) ? done() : fail(GONE);
}
export async function saveDecision(id: unknown, on: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id) || typeof on !== "boolean") return fail(NO_POINT);
  return store.saveDecision(id, on) ? done() : fail(NO_POINT);
}
export async function turnIntoTask(id: unknown, on: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id) || typeof on !== "boolean") return fail(NO_POINT);
  return store.turnIntoTask(id, on) ? done() : fail(NO_POINT);
}

/**
 * Who the lead is. The name already shown for the current lead keeps their member, even when inactive. Otherwise a
 * typed name is matched to one active team member when exactly one has it; else the name stays typed. "" clears it.
 */
export async function saveMe(name: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (typeof name !== "string" || name.trim().length > 80) return fail("Give your name of up to 80 characters.");
  const typed = name.trim();
  if (!typed) {
    saveSettings({ me: null });
    return done();
  }
  const members = listMembers();
  const key = foldName(typed);
  const id = getSettings().me?.memberId;
  const own = members.find((m) => m.id === id && foldName(memberName(m, members)) === key);
  const matches = members.filter(
    (m) => m.active && (foldName(m.name) === key || foldName(memberName(m, members)) === key),
  );
  const member = own ?? (matches.length === 1 ? matches[0] : null);
  saveSettings({ me: { memberId: member?.id ?? null, name: member ? member.name : tidyName(typed) } });
  return done();
}

/** A word of 1 to 60 characters on one line, with a letter or digit in it. "" when it is not. */
const teamWord = (v: unknown) => {
  const w = typeof v === "string" ? v.trim() : "";
  return w && w.length <= 60 && !/[\r\n]/.test(w) && /[\p{L}\p{N}]/u.test(w) ? w : "";
};
/** A word is fixed or undone only while no transcript or summary of the meeting is being written. */
function wordsBusy(meetingId: number): boolean {
  return store.getRecording(meetingId)?.state === "working" || store.stillRunning(getMode(), meetingId);
}
const WORDS_BUSY = "Fix words when the transcript is finished and no summary is being written.";

/** The lead corrects a word in one meeting: its summary, points and lines. The pair is kept for later meetings too. */
export async function fixWord(
  meetingId: unknown,
  heard: unknown,
  word: unknown,
  from: unknown,
): Promise<Result & { undo?: string }> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  const [h, w] = [teamWord(heard), teamWord(word)];
  if (!h || !w) return fail("Use a word of up to 60 characters, with a letter or digit.");
  if (h === w) return fail("The correct spelling is the same as the word heard.");
  if (wordsBusy(meetingId)) return fail(WORDS_BUSY);
  const undo = store.fixWordInMeeting(meetingId, h, w);
  return undo ? { ...done(), undo } : fail("That is not in this meeting.");
}
export async function undoWord(meetingId: unknown, token: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(meetingId) || !store.getMeeting(meetingId)) return fail(GONE);
  if (wordsBusy(meetingId)) return fail(WORDS_BUSY);
  if (typeof token !== "string") return fail("That change is no longer there.");
  return store.undoWordFix(meetingId, token) ? done() : fail("That change is no longer there.");
}

/** What is finished so far is kept, so it can go on later. */
export async function stopSummary(id: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id)) return fail(GONE);
  store.failJob(getMode(), id, "Stopped.");
  return done();
}
