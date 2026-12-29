/** Meetings in SQLite. `mode` is passed where a long job must keep writing to the file it started in. */
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isDay } from "../dates";
import {
  all,
  allIn,
  db,
  getMode,
  getSettings,
  listMembers,
  type Mode,
  saveSettings,
  teamNames,
  tx,
  upsert,
} from "../db";
import { addNote, deleteNote, listNotes } from "../knowledge/store";
import { memberName } from "../member-name";
import { foldName, tidyName } from "../names";
import type {
  Issue,
  Meeting,
  MeetingKind,
  MeetingLine,
  MeetingPoint,
  Member,
  PointKind,
  PointState,
  Recording,
  Topic,
  Transcript,
  Voice,
} from "../types";
import { assigneeOf, type Bucket, bucketOf, isMe, leadOf } from "./mine";
import { likeliest, MIN_SECONDS, match, mergeSame, PRINT_MODEL, remembered } from "./prints";
import { replaceWords, type TeamWord } from "./words";

export const listMeetings = () => all<Meeting>("SELECT * FROM meeting ORDER BY day DESC, id DESC");
export const getMeeting = (id: number, mode: Mode = getMode()) =>
  allIn<Meeting>(mode, "SELECT * FROM meeting WHERE id=?", id)[0] ?? null;
/** A meeting as the list shows it: with what still has to happen before its summary is there, and who is in it. */
export type MeetingRow = Meeting & {
  next: "" | "transcribing" | "transcript" | "names" | "writing" | "summary";
  /** Team members named as speakers, or owning a task. */
  people: number[];
};
/**
 * Confirmed speakers, and owners of to-dos: the point's own member, or else (only when the point names no one) the
 * member of its confirmed voice. Suggested voices count for nobody.
 */
const peopleByMeeting = () => {
  const people = new Map<number, number[]>();
  const pairs = all<{ meetingId: number; memberId: number }>(
    `SELECT meetingId, memberId FROM (
       SELECT meetingId, memberId FROM voice WHERE suggested = 0
       UNION
       SELECT p.meetingId, COALESCE(p.memberId, CASE WHEN p.owner = '' AND v.suggested = 0 THEN v.memberId END) AS memberId
       FROM meeting_point p LEFT JOIN voice v ON v.id = p.voiceId WHERE p.kind = 'todo' AND p.state <> 'dismissed'
       UNION
       SELECT id, withId FROM meeting WHERE kind = 'oneonone'
     ) WHERE memberId IS NOT NULL ORDER BY memberId`,
  );
  for (const r of pairs) people.set(r.meetingId, [...(people.get(r.meetingId) ?? []), Number(r.memberId)]);
  return people;
};
export const meetingRows = (): MeetingRow[] => {
  const people = peopleByMeeting();
  return all<Omit<MeetingRow, "people">>(
    `SELECT m.*, CASE
       WHEN EXISTS (SELECT 1 FROM recording WHERE meetingId = m.id AND state = 'working' AND runner = ?1) THEN 'transcribing'
       WHEN EXISTS (SELECT 1 FROM summary_job WHERE meetingId = m.id AND state = 'running' AND runner = ?1) THEN 'writing'
       WHEN m.summary <> '' THEN ''
       WHEN NOT EXISTS (SELECT 1 FROM meeting_line WHERE meetingId = m.id) THEN 'transcript'
       WHEN EXISTS (SELECT 1 FROM voice WHERE meetingId = m.id AND (suggested = 1 OR (memberId IS NULL AND name = ''))) THEN 'names'
       ELSE 'summary' END AS next
     FROM meeting m ORDER BY m.day DESC, m.id DESC`,
    RUNNER,
  ).map((m) => ({ ...m, people: people.get(m.id) ?? [] }));
};
/** A meeting as the library shows it. */
export type LibraryRow = MeetingRow & {
  /** The voices that have lines. */
  speakers: { id: number; name: string; unnamed: boolean; suggested: boolean }[];
  /** When each line was said; no text. */
  lines: { n: number; voiceId: number; at: number | null }[];
  /** Points that were not removed. */
  counts: { todo: number; decision: number; question: number };
  /** Tasks nobody has checked or done yet. */
  toCheck: number;
  /** Voices still to be named or confirmed. */
  toName: number;
};
/** meetingRows() with what a library row draws, read in a few queries for all meetings at once. */
export function libraryRows(): LibraryRow[] {
  const members = listMembers();
  const lines = Map.groupBy(
    all<{ meetingId: number; n: number; voiceId: number; at: number | null }>(
      "SELECT meetingId, n, voiceId, at FROM meeting_line ORDER BY meetingId, n",
    ),
    (l) => l.meetingId,
  );
  const voices = Map.groupBy(
    all<Voice>("SELECT * FROM voice WHERE id IN (SELECT voiceId FROM meeting_line) ORDER BY id"),
    (v) => v.meetingId,
  );
  const points = Map.groupBy(
    all<{ meetingId: number; kind: PointKind; n: number; toCheck: number }>(
      `SELECT meetingId, kind, COUNT(*) AS n, SUM(state = 'suggested' AND done = 0) AS toCheck
       FROM meeting_point WHERE state <> 'dismissed' GROUP BY meetingId, kind`,
    ),
    (p) => p.meetingId,
  );
  return meetingRows().map((m) => {
    const mine = points.get(m.id) ?? [];
    const of = (kind: PointKind) => mine.find((p) => p.kind === kind);
    const speakers = (voices.get(m.id) ?? []).map((v) => ({
      id: v.id,
      name: voiceName(v, members),
      unnamed: v.memberId === null && !v.name,
      suggested: !!v.suggested,
    }));
    return {
      ...m,
      speakers,
      lines: (lines.get(m.id) ?? []).map(({ n, voiceId, at }) => ({ n, voiceId, at })),
      counts: { todo: of("todo")?.n ?? 0, decision: of("decision")?.n ?? 0, question: of("question")?.n ?? 0 },
      toCheck: of("todo")?.toCheck ?? 0,
      toName: speakers.filter((s) => s.suggested || s.unnamed).length,
    };
  });
}
/** Parts are filed under their first line; word corrections from here up, so both kinds fit in one list. */
export const FIX_FROM = 1_000_000;
/** `person` is kept only for a 1:1; any other kind clears it. */
export function editMeeting(
  id: number,
  title: string,
  kind: MeetingKind,
  person: { id: number | null; name: string } | null = null,
) {
  const d = db();
  tx(d, () => {
    // Notes from a summary that broke off were taken for the old kind. Word corrections stay: they do not depend on it.
    d.prepare(
      "DELETE FROM summary_part WHERE meetingId IN (SELECT id FROM meeting WHERE id=? AND kind<>?) AND n < ?",
    ).run(id, kind, FIX_FROM);
    const oneOnOne = kind === "oneonone";
    if (oneOnOne) {
      // A 1:1's words never stay in Knowledge, where Ask Shlomi reads them: the notes saved from its points go.
      const saved = d.prepare("SELECT noteId FROM meeting_point WHERE meetingId=? AND noteId IS NOT NULL").all(id) as {
        noteId: number;
      }[];
      // Reset the points first: deleting a note clears its `noteId`, and they could no longer be found.
      d.prepare("UPDATE meeting_point SET noteId=NULL, state='suggested' WHERE meetingId=? AND noteId IS NOT NULL").run(
        id,
      );
      for (const { noteId } of saved) deleteNote(noteId);
    }
    d.prepare("UPDATE meeting SET title=?, kind=?, withId=?, withName=? WHERE id=?").run(
      title,
      kind,
      oneOnOne ? (person?.id ?? null) : null,
      oneOnOne ? (person?.name ?? "") : "",
      id,
    );
  });
}
export const listVoices = (meetingId: number) =>
  all<Voice>("SELECT * FROM voice WHERE meetingId=? ORDER BY id", meetingId);
/** Only a line the lead has fixed carries its first words: `originalText` is left out otherwise. */
export const listLines = (meetingId: number): MeetingLine[] =>
  all<Omit<MeetingLine, "originalText"> & { originalText: string | null }>(
    "SELECT n, voiceId, at, text, originalText FROM meeting_line WHERE meetingId=? ORDER BY n",
    meetingId,
  ).map(({ originalText, ...l }) => (originalText === null ? l : { ...l, originalText }));

/** `mine` is stored as 1, 0 or NULL; read as true, false or null. */
const mineOf = (v: unknown): boolean | null => (v === null || v === undefined ? null : !!v);
/** A point as the table holds it: `original` is JSON text. */
type PointRow = Omit<MeetingPoint, "original"> & { original: string | null };
/** Null when the point was never edited by the lead. */
const parseOriginal = (v: unknown): MeetingPoint["original"] =>
  typeof v === "string" ? (JSON.parse(v) as MeetingPoint["original"]) : null;
const point = (p: PointRow): MeetingPoint => ({
  ...p,
  auto: !!p.auto,
  done: !!p.done,
  mine: mineOf(p.mine),
  original: parseOriginal(p.original),
});
/** Dismissed points are taken off the lists; they are kept for listDismissed. */
export const listPoints = (meetingId: number) =>
  all<PointRow>(
    "SELECT * FROM meeting_point WHERE meetingId=? AND state <> 'dismissed' ORDER BY done, id",
    meetingId,
  ).map(point);
export const listDismissed = (meetingId: number) =>
  all<PointRow>("SELECT * FROM meeting_point WHERE meetingId=? AND state = 'dismissed' ORDER BY id", meetingId).map(
    point,
  );
/** Every voice and every to-do point, for Ask Shlomi. Read only. */
export const listAllVoices = () => all<Voice>("SELECT * FROM voice ORDER BY id");
export const listAllPoints = () =>
  all<PointRow>("SELECT * FROM meeting_point WHERE state <> 'dismissed' ORDER BY id").map(point);
/** Where a point came from: Troop wrote it (ai) or a person did (user). `auto` is the only record of it. */
export const sourceOf = (p: { auto: boolean | number }): "ai" | "user" => (p.auto ? "ai" : "user");

export type OpenPoint = MeetingPoint & {
  title: string;
  day: string;
  meetingKind: MeetingKind;
  /** The member a 1:1 is with, and their name then. Null and "" for other kinds. */
  withId?: number | null;
  withName?: string;
  who: string;
  /** The member it is for, or null. Set for to-dos and questions, not for changes. */
  assigneeId?: number | null;
  /** Mine, someone else's, or nobody's. See mine.ts. */
  bucket: Bucket;
};
/** The lead's name as shown for their own tasks. */
const whoIsMe = (me: { name: string } | null) => me?.name ?? "";
/** What meetings left to do and nobody has ticked off yet, from the newest meeting back. */
const open = (kind: PointKind): OpenPoint[] => {
  const members = listMembers();
  const me = leadOf(getSettings().me, members);
  return all<
    Omit<OpenPoint, "mine" | "bucket" | "original"> & {
      mine: number | null;
      original: string | null;
      voiceMember: number | null;
      voiceName: string | null;
      suggested: number | null;
    }
  >(
    `SELECT p.*, m.title, m.day, m.kind AS meetingKind, m.withId, m.withName, v.memberId AS voiceMember, v.name AS voiceName, v.suggested,
       COALESCE(pm.name, NULLIF(p.owner, ''), CASE WHEN v.suggested = 1 THEN COALESCE(mb.name, NULLIF(v.name, '')) || ', not checked' ELSE COALESCE(mb.name, NULLIF(v.name, '')) END, CASE WHEN p.kind = 'todo' AND v.id IS NOT NULL THEN COALESCE(NULLIF(v.label, ''), 'Unknown voice') END, '') AS who FROM meeting_point p
     JOIN meeting m ON m.id = p.meetingId LEFT JOIN voice v ON v.id = p.voiceId LEFT JOIN member mb ON mb.id = v.memberId
     LEFT JOIN member pm ON pm.id = p.memberId
     WHERE p.kind = ? AND p.done = 0 AND p.state <> 'dismissed'
       AND (p.kind <> 'question' OR p.state <> 'checked') ORDER BY m.day DESC, m.id DESC, p.id`,
    kind,
  ).map(({ voiceMember, voiceName, suggested, mine, original, ...p }) => {
    // The point's own member, or else the member of its voice when the point names no one.
    const fromVoice = p.memberId === null && p.owner === "";
    const member = members.find((m) => m.id === (fromVoice ? voiceMember : p.memberId));
    let who = member ? memberName(member, members) + (fromVoice && suggested ? ", not checked" : "") : p.who;
    const voice =
      suggested === null ? undefined : { memberId: voiceMember, name: voiceName ?? "", suggested: !!suggested };
    // Questions have no assignee: only a claim makes one the lead's.
    const a = kind === "todo" ? assigneeOf({ memberId: p.memberId, owner: p.owner }, voice) : null;
    const bucket = bucketOf({ ...p, mine: mineOf(mine) }, a, me);
    // A claimed task names the lead; one the lead gave back names nobody they are.
    if (bucket === "mine" && me) who = me.name;
    else if (mineOf(mine) === false && isMe(a, me)) who = "";
    let assigneeId = member?.id ?? null;
    if (bucket === "mine") assigneeId = me?.memberId ?? null;
    else if ((mineOf(mine) === false && isMe(a, me)) || (fromVoice && suggested)) assigneeId = null;
    return {
      ...p,
      mine: mineOf(mine),
      original: parseOriginal(original),
      done: false,
      auto: !!p.auto,
      who,
      assigneeId,
      bucket,
    };
  });
};
export const openTodos = () => open("todo");
export const openQuestions = () => open("question");
/** What the last team meeting and the last outside meeting that suggested changes wanted to change, without what is ticked off. */
export const openChanges = (): OpenPoint[] => {
  const me = leadOf(getSettings().me, listMembers());
  return all<Omit<OpenPoint, "mine" | "bucket" | "original"> & { mine: number | null; original: string | null }>(
    `SELECT p.*, m.title, m.day, m.kind AS meetingKind, m.withId, m.withName, '' AS who FROM meeting_point p JOIN meeting m ON m.id = p.meetingId
     WHERE p.kind = 'change' AND p.done = 0 AND p.state <> 'dismissed' AND m.id IN (
       SELECT id FROM (
         SELECT x.id, ROW_NUMBER() OVER (PARTITION BY x.kind = 'outside' ORDER BY x.day DESC, x.id DESC) AS place
         FROM meeting x
         WHERE x.kind <> 'oneonone'
           AND EXISTS (SELECT 1 FROM meeting_point c WHERE c.meetingId = x.id AND c.kind = 'change' AND c.state <> 'dismissed'))
       WHERE place = 1)
     ORDER BY m.day DESC, m.id DESC, p.id`,
  ).map(({ mine, original, ...p }) => {
    // Changes and questions have no assignee: mine when claimed, otherwise unassigned.
    const bucket = bucketOf({ ...p, mine: mineOf(mine) }, null, me);
    return {
      ...p,
      mine: mineOf(mine),
      original: parseOriginal(original),
      auto: !!p.auto,
      done: false,
      bucket,
      who: bucket === "mine" ? whoIsMe(me) : "",
    };
  });
};
/** Lead's claim on a point: true = mine, false = not mine. False when no point has that id. */
export function claimPoint(id: number, mine: boolean): boolean {
  return Number(db().prepare("UPDATE meeting_point SET mine=? WHERE id=?").run(Number(mine), id).changes) > 0;
}

export type Hit = Pick<MeetingLine, "n" | "at" | "text"> & {
  meetingId: number;
  title: string;
  day: string;
  who: string;
};
/** `only`: when given, just the lines of these meetings. */
export function searchLines(words: string, limit = 50, only?: number[]): Hit[] {
  const like = `%${words.replace(/[\\%_]/g, "\\$&")}%`;
  const within = only ? " AND l.meetingId IN (SELECT value FROM json_each(?))" : "";
  const members = listMembers();
  return all<Hit & { memberId: number | null }>(
    `SELECT l.meetingId, l.n, l.at, l.text, m.title, m.day, v.memberId, COALESCE(mb.name, NULLIF(v.name, ''), v.label, '') AS who
     FROM meeting_line l JOIN meeting m ON m.id = l.meetingId
     LEFT JOIN voice v ON v.id = l.voiceId LEFT JOIN member mb ON mb.id = v.memberId
     WHERE l.text LIKE ? ESCAPE '\\'${within} ORDER BY m.day DESC, m.id DESC, l.n LIMIT ?`,
    ...(only ? [like, JSON.stringify(only)] : [like]),
    limit,
  ).map(({ memberId, ...h }) => {
    const member = members.find((m) => m.id === memberId);
    return member ? { ...h, who: memberName(member, members) } : h;
  });
}

/** `withId` and `withName` are used only by a 1:1; other kinds store none. */
export type About = {
  title: string;
  day: string;
  kind: MeetingKind;
  withId?: number | null;
  withName?: string;
  time?: string;
};
// Called only inside a transaction, so two meetings cannot take the same number.
const insertMeeting = (d: DatabaseSync, m: About) => {
  // Above every meeting now and every one deleted before, so a deleted meeting's number is never given out again.
  const top = Number(
    d.prepare("SELECT MAX(id) AS m FROM (SELECT id FROM meeting UNION ALL SELECT id FROM meeting_gone)").get()?.m ?? 0,
  );
  const oneOnOne = m.kind === "oneonone";
  return Number(
    d
      .prepare("INSERT INTO meeting (id, title, day, kind, withId, withName, time) VALUES (?,?,?,?,?,?,?)")
      .run(
        top + 1,
        m.title,
        m.day,
        m.kind,
        oneOnOne ? (m.withId ?? null) : null,
        oneOnOne ? (m.withName ?? "") : "",
        m.time ?? "",
      ).lastInsertRowid,
  );
};

/** Returns the ids of the new voices, in the order of `t.voices`. */
function writeTranscript(d: DatabaseSync, id: number, t: Transcript): number[] {
  // The new voices get ids above every voice now and every one deleted before, including those of deleted meetings,
  // so an old id on an open page never names a new voice.
  const top = Number(
    d.prepare("SELECT MAX(id) AS m FROM (SELECT id FROM voice UNION ALL SELECT id FROM voice_gone)").get()?.m ?? 0,
  );
  d.prepare("UPDATE meeting SET seconds=? WHERE id=?").run(t.seconds, id);
  const voice = d.prepare("INSERT INTO voice (id, meetingId, label) VALUES (?,?,?)");
  const ids = t.voices.map((label, i) => Number(voice.run(top + 1 + i, id, label).lastInsertRowid));
  // Voices take their lines with them, so the lines are written only after this.
  d.prepare("DELETE FROM voice WHERE meetingId=? AND id<=?").run(id, top);
  const line = d.prepare("INSERT INTO meeting_line (meetingId, n, voiceId, at, text) VALUES (?,?,?,?,?)");
  // Known mistakes of the team are fixed in new lines, so a meeting heard again reads right too.
  const pairs = teamPairs(d);
  for (const [n, l] of t.lines.entries()) line.run(id, n + 1, ids[l.voice] ?? null, l.at, replaceWords(l.text, pairs));
  return ids;
}
export function addMeeting(m: About, t: Transcript): number {
  const d = db();
  return tx(d, () => {
    const id = insertMeeting(d, m);
    writeTranscript(d, id, t);
    return id;
  });
}
export function deleteMeeting(id: number) {
  db().prepare("DELETE FROM meeting WHERE id=?").run(id);
}

/**
 * Notes that name a guest are written again, as nameVoice does. A running summary keeps its notes. Word corrections
 * stay. Run after the names change, so the meetings of `owner` are found.
 */
function dropNotesOf(d: DatabaseSync, guestId: number, owner: string) {
  d.prepare(
    `DELETE FROM summary_part WHERE n < ?
     AND (meetingId IN (SELECT meetingId FROM voice WHERE guestId=?)
          OR meetingId IN (SELECT meetingId FROM meeting_point WHERE memberId IS NULL AND owner=?))
     AND NOT EXISTS (SELECT 1 FROM summary_job WHERE meetingId = summary_part.meetingId AND state='running' AND runner=?)`,
  ).run(FIX_FROM, guestId, owner, RUNNER);
}

/**
 * The guest a typed name stands for, made if new. Names are the same when they differ only in case or spacing.
 * Null for a team member's name: that is a member, not a guest.
 */
function guestFor(d: DatabaseSync, typed: string): { id: number; name: string } | null {
  const key = foldName(typed);
  if (!key || teamNames(d).has(key)) return null;
  const found = d
    .prepare("SELECT id, name FROM guest ORDER BY id")
    .all()
    .find((g) => foldName(String(g.name)) === key);
  if (found) return { id: Number(found.id), name: String(found.name) };
  const name = tidyName(typed);
  return { id: Number(d.prepare("INSERT INTO guest (name) VALUES (?)").run(name).lastInsertRowid), name };
}

/** Removes a guest that no voice is named after and no task is owned by. A typo fixed this way leaves nothing behind. */
function dropGuestIfUnused(d: DatabaseSync, id: number) {
  const g = d.prepare("SELECT name FROM guest WHERE id=?").get(id);
  if (!g) return;
  if (d.prepare("SELECT 1 FROM voice WHERE guestId=?").get(id)) return;
  if (d.prepare("SELECT 1 FROM meeting_point WHERE memberId IS NULL AND owner=?").get(String(g.name))) return;
  d.prepare("DELETE FROM guest WHERE id=?").run(id);
}

/**
 * The name is stored next to the link so the transcript still reads well after someone leaves the team.
 * A typed name of someone outside the team makes a guest, kept in the guest list. A team member's name makes none.
 * False when no voice has that id, so an old page can be told so.
 * `onlySuggested`: the change is made only while the voice is still a suggestion, checked before anything is written.
 */
export function nameVoice(
  id: number,
  who: { member: Member } | { name: string; guestId?: number },
  onlySuggested = false,
): boolean {
  const d = db();
  return tx(d, () => {
    const voice = d.prepare("SELECT guestId, suggested FROM voice WHERE id=?").get(id);
    if (!voice || (onlySuggested && !Number(voice.suggested))) return false;
    const previous = voice.guestId === null ? null : Number(voice.guestId);
    let guest: { id: number; name: string } | null = null;
    if ("name" in who && who.name.trim()) {
      if (who.guestId === undefined) guest = guestFor(d, who.name);
      else {
        // A guest picked from the list keeps its link, even when a team member has the same name.
        const picked = d.prepare("SELECT id, name FROM guest WHERE id=?").get(who.guestId);
        if (!picked) return false;
        guest = { id: Number(picked.id), name: String(picked.name) };
      }
    }
    const [memberId, name] = "member" in who ? [who.member.id, who.member.name] : [null, guest ? guest.name : who.name];
    d.prepare("UPDATE voice SET memberId=?, name=?, guestId=?, suggested=0 WHERE id=?").run(
      memberId,
      name,
      guest?.id ?? null,
      id,
    );
    // A team member's name typed by hand links to no one, so its print goes. A guest's print stays, and so does the print
    // when a name is cleared.
    if (memberId === null && name && !guest) d.prepare("DELETE FROM voice_print WHERE voiceId=?").run(id);
    if (previous !== null && previous !== guest?.id) dropGuestIfUnused(d, previous);
    // Notes from a summary that broke off still name the old voice. A running summary keeps its notes: it still adds to
    // them. Word corrections stay: they do not depend on names.
    d.prepare(
      `DELETE FROM summary_part WHERE meetingId = (SELECT meetingId FROM voice WHERE id=?) AND n < ?
       AND NOT EXISTS (SELECT 1 FROM summary_job WHERE meetingId = summary_part.meetingId AND state='running' AND runner=?)`,
    ).run(id, FIX_FROM, RUNNER);
    return true;
  });
}
/** The lead has checked a suggested name: it stays, and the voice's print counts from now on. False when there is no suggestion to confirm. */
export function confirmVoice(id: number): boolean {
  return Number(db().prepare("UPDATE voice SET suggested=0 WHERE id=? AND suggested=1").run(id).changes) > 0;
}

/* Voice prints: kept on this computer only. Their rows never leave this file, except through the functions below. */

/**
 * The confirmed prints of active people and of guests in this data set, read in one query. A guest's id is sent as
 * negative, so it never meets a member's: `-guestId` in the result is a guest (ids of guests start at 1).
 */
function learnt(d: DatabaseSync) {
  return d
    .prepare(
      `SELECT v.memberId, v.guestId, p.print, p.seconds FROM voice_print p
       JOIN voice v ON v.id = p.voiceId LEFT JOIN member m ON m.id = v.memberId
       WHERE v.suggested = 0 AND (v.guestId IS NOT NULL OR m.active = 1) AND p.model = ? AND p.seconds >= ?`,
    )
    .all(PRINT_MODEL, MIN_SECONDS)
    .map((r) => ({
      memberId: r.guestId ? -Number(r.guestId) : Number(r.memberId),
      print: JSON.parse(String(r.print)) as number[],
      seconds: Number(r.seconds),
    }));
}
/** A person offered for a voice with no name: a team member or a guest. */
export interface Guess {
  memberId: number | null;
  guestId: number | null;
  name: string;
}
/**
 * Up to three people this voice may be: those it sounds most like, then active members that no voice of the meeting
 * has yet, by name.
 */
export function guessPeople(voiceId: number): Guess[] {
  const meetingId = meetingOfVoice(voiceId);
  if (meetingId === null) return [];
  const d = db();
  const row = d.prepare("SELECT print, seconds FROM voice_print WHERE voiceId=? AND model=?").get(voiceId, PRINT_MODEL);
  const print = row ? { print: JSON.parse(String(row.print)) as number[], seconds: Number(row.seconds) } : null;
  const members = listMembers();
  const guests = listGuests();
  const asMember = (m: Member): Guess => ({ memberId: m.id, guestId: null, name: memberName(m, members) });
  // A negative id is a guest (see learnt).
  const out = likeliest(print, remembered(learnt(d)), 3).flatMap((id): Guess[] => {
    if (id < 0) return guests.filter((g) => g.id === -id).map((g) => ({ memberId: null, guestId: g.id, name: g.name }));
    return members.filter((m) => m.id === id).map(asMember);
  });
  const taken = new Set([...listVoices(meetingId), ...out].map((x) => x.memberId));
  const others = members
    .filter((m) => m.active && !taken.has(m.id))
    .map(asMember)
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...out, ...others].slice(0, 3);
}
/** Whether this voice has a print long enough to know it again, once it is named. */
export const voiceRemembered = (voiceId: number): boolean =>
  all<{ found: number }>(
    "SELECT 1 AS found FROM voice_print WHERE voiceId=? AND model=? AND seconds >= ?",
    voiceId,
    PRINT_MODEL,
    MIN_SECONDS,
  ).length > 0;
/** The people whose voices are remembered, by name. Inactive people are listed too. */
export function rememberedVoices(): { id: number; name: string; meetings: number }[] {
  const members = listMembers();
  return all<{ id: number; name: string; meetings: number }>(
    `SELECT m.id, m.name, COUNT(DISTINCT v.meetingId) AS meetings FROM voice_print p
     JOIN voice v ON v.id = p.voiceId JOIN member m ON m.id = v.memberId
     WHERE v.suggested = 0 AND p.model = ? AND p.seconds >= ?
     GROUP BY m.id ORDER BY m.name`,
    PRINT_MODEL,
    MIN_SECONDS,
  ).map((p) => {
    const m = members.find((x) => x.id === p.id);
    return { ...p, name: m ? memberName(m, members) : p.name };
  });
}
export const hasPrints = () => all<{ found: number }>("SELECT 1 AS found FROM voice_print LIMIT 1").length > 0;
/** Forgets the voice of one person. Their names in meetings stay. */
export function forgetVoice(memberId: number) {
  db().prepare("DELETE FROM voice_print WHERE voiceId IN (SELECT id FROM voice WHERE memberId=?)").run(memberId);
}
/** Forgets every voice, the unnamed ones too. */
export function forgetVoices() {
  db().prepare("DELETE FROM voice_print").run();
}

/* Guests: people outside the team, kept by name. Never members, so team pages and Jira do not see them. */

export interface Guest {
  id: number;
  name: string;
  /** Meetings with a voice named after the guest. */
  meetings: number;
  /** A confirmed voice print is kept for the guest, so their voice is recognised. */
  voice: boolean;
}
export function listGuests(): Guest[] {
  return all<Omit<Guest, "voice"> & { voice: number }>(
    `SELECT g.id, g.name, (SELECT COUNT(DISTINCT meetingId) FROM voice WHERE guestId = g.id) AS meetings,
       EXISTS (SELECT 1 FROM voice v JOIN voice_print p ON p.voiceId = v.id
               WHERE v.guestId = g.id AND v.suggested = 0 AND p.model = ? AND p.seconds >= ?) AS voice
     FROM guest g ORDER BY g.name`,
    PRINT_MODEL,
    MIN_SECONDS,
  ).map((g) => ({ ...g, voice: !!g.voice }));
}
/** The lead typed as a guest-like name: when that person is renamed or merged, the lead's name follows. */
function followMe(old: string, name: string) {
  const me = getSettings().me;
  if (me && me.memberId === null && foldName(me.name) === foldName(old)) saveSettings({ me: { memberId: null, name } });
}
/** A guest named like another guest or a team member is refused. A change of case alone is allowed. False when refused or no guest has the id. */
export function renameGuest(id: number, typed: string): boolean {
  const d = db();
  return tx(d, () => {
    const g = d.prepare("SELECT name FROM guest WHERE id=?").get(id);
    const name = tidyName(typed);
    const key = foldName(name);
    if (!g || !key || teamNames(d).has(key)) return false;
    const taken = d
      .prepare("SELECT id, name FROM guest WHERE id<>?")
      .all(id)
      .some((o) => foldName(String(o.name)) === key);
    if (taken) return false;
    const old = String(g.name);
    d.prepare("UPDATE guest SET name=? WHERE id=?").run(name, id);
    d.prepare("UPDATE voice SET name=? WHERE guestId=?").run(name, id);
    d.prepare("UPDATE meeting_point SET owner=? WHERE memberId IS NULL AND owner=?").run(name, old);
    followMe(old, name);
    dropNotesOf(d, id, name);
    return true;
  });
}
/** `fromId` goes into `intoId`: its voices and tasks now name `intoId`. False when either guest is missing or they are the same. */
export function mergeGuests(fromId: number, intoId: number): boolean {
  const d = db();
  return tx(d, () => {
    const from = fromId === intoId ? undefined : d.prepare("SELECT name FROM guest WHERE id=?").get(fromId);
    const into = fromId === intoId ? undefined : d.prepare("SELECT name FROM guest WHERE id=?").get(intoId);
    if (!from || !into) return false;
    const intoName = String(into.name);
    d.prepare("UPDATE voice SET guestId=?, name=? WHERE guestId=?").run(intoId, intoName, fromId);
    d.prepare("UPDATE meeting_point SET owner=? WHERE memberId IS NULL AND owner=?").run(intoName, String(from.name));
    followMe(String(from.name), intoName);
    dropNotesOf(d, intoId, intoName);
    // The prints of both stay on the voices, so the merged person is recognised from either.
    d.prepare("DELETE FROM guest WHERE id=?").run(fromId);
    return true;
  });
}
/**
 * Their voice prints go, and suggested names are taken back, as for a member. A name the lead confirmed stays as plain
 * text. False when no guest has the id.
 */
export function forgetGuest(id: number): boolean {
  const d = db();
  return tx(d, () => {
    const g = d.prepare("SELECT name FROM guest WHERE id=?").get(id);
    if (!g) return false;
    dropNotesOf(d, id, String(g.name));
    d.prepare("DELETE FROM voice_print WHERE voiceId IN (SELECT id FROM voice WHERE guestId=?)").run(id);
    d.prepare("UPDATE voice SET name='', guestId=NULL, suggested=0 WHERE guestId=? AND suggested=1").run(id);
    d.prepare("UPDATE voice SET guestId=NULL WHERE guestId=?").run(id);
    d.prepare("DELETE FROM guest WHERE id=?").run(id);
    return true;
  });
}

/** True while the meeting of this voice is written again, so the voice is about to be replaced. */
export function writingVoice(id: number): boolean {
  const row = all<{ meetingId: number }>("SELECT meetingId FROM voice WHERE id=?", id)[0];
  return !!row && getRecording(row.meetingId)?.state === "working";
}
export { memberName };
export function voiceName(v: Voice, members: Member[]): string {
  const m = members.find((x) => x.id === v.memberId);
  return (m && memberName(m, members)) || v.name || v.label || "Unknown voice";
}
/** The meeting a voice belongs to, or null when no voice has that id. */
export function meetingOfVoice(id: number): number | null {
  const row = all<{ meetingId: number }>("SELECT meetingId FROM voice WHERE id=?", id)[0];
  return row ? row.meetingId : null;
}

/**
 * Lines `first` to `last` of a meeting go to one of its voices, or to a new voice when `voiceId` is null. A voice that
 * loses its last line goes too, unless it has a name, a person or a task. False when there is no such line, or the
 * voice is not of this meeting.
 */
export function moveLines(meetingId: number, first: number, last: number, voiceId: number | null): boolean {
  const d = db();
  return tx(d, () => {
    if (!d.prepare("SELECT 1 FROM meeting_line WHERE meetingId=? AND n BETWEEN ? AND ?").get(meetingId, first, last))
      return false;
    let target = voiceId;
    if (target !== null) {
      if (!d.prepare("SELECT 1 FROM voice WHERE id=? AND meetingId=?").get(target, meetingId)) return false;
    } else {
      // Above every voice now and every one deleted before, as in writeTranscript.
      const top = Number(
        d.prepare("SELECT MAX(id) AS m FROM (SELECT id FROM voice UNION ALL SELECT id FROM voice_gone)").get()?.m ?? 0,
      );
      // One more than the highest "Speaker N" of this meeting.
      const numbers = d
        .prepare("SELECT label FROM voice WHERE meetingId=?")
        .all(meetingId)
        .map((r) => /^Speaker (\d+)$/.exec(String(r.label))?.[1])
        .filter((n): n is string => n !== undefined)
        .map(Number);
      d.prepare("INSERT INTO voice (id, meetingId, label) VALUES (?,?,?)").run(
        top + 1,
        meetingId,
        `Speaker ${Math.max(0, ...numbers) + 1}`,
      );
      target = top + 1;
    }
    const givers = d
      .prepare("SELECT DISTINCT voiceId FROM meeting_line WHERE meetingId=? AND n BETWEEN ? AND ? AND voiceId<>?")
      .all(meetingId, first, last, target)
      .map((r) => Number(r.voiceId));
    d.prepare("UPDATE meeting_line SET voiceId=? WHERE meetingId=? AND n BETWEEN ? AND ?").run(
      target,
      meetingId,
      first,
      last,
    );
    const emptied = d.prepare(
      `DELETE FROM voice WHERE id=? AND meetingId=? AND memberId IS NULL AND name = ''
       AND NOT EXISTS (SELECT 1 FROM meeting_line WHERE voiceId=?) AND NOT EXISTS (SELECT 1 FROM meeting_point WHERE voiceId=?)`,
    );
    for (const id of givers) emptied.run(id, meetingId, id, id);
    // Notes of a stopped summary name the speakers as they were; the notes are written again. Corrections stay.
    if (givers.length) d.prepare("DELETE FROM summary_part WHERE meetingId=? AND n<?").run(meetingId, FIX_FROM);
    return true;
  });
}
/**
 * Every line and task of voice `fromId` goes to `intoId`, and `fromId` is removed. `intoId` takes the person and the
 * name of `fromId` when it has neither, or when its own name is only suggested and `fromId`'s is confirmed.
 * False unless both voices are of the same meeting.
 */
export function mergeVoices(fromId: number, intoId: number): boolean {
  const d = db();
  return tx(d, () => {
    const pair = d
      .prepare("SELECT id, meetingId, memberId, guestId, name, suggested FROM voice WHERE id IN (?,?)")
      .all(fromId, intoId);
    const from = pair.find((v) => Number(v.id) === fromId);
    const into = pair.find((v) => Number(v.id) === intoId);
    if (fromId === intoId || !from || !into || Number(from.meetingId) !== Number(into.meetingId)) return false;
    d.prepare("UPDATE meeting_line SET voiceId=? WHERE voiceId=?").run(intoId, fromId);
    d.prepare("UPDATE meeting_point SET voiceId=? WHERE voiceId=?").run(intoId, fromId);
    const blank = into.memberId === null && into.name === "";
    const confirmed = !from.suggested && (from.memberId !== null || from.name !== "");
    const takes = blank || (!!into.suggested && confirmed);
    if (takes)
      d.prepare("UPDATE voice SET memberId=?, guestId=?, name=?, suggested=? WHERE id=?").run(
        from.memberId ?? null,
        from.guestId ?? null,
        from.name ?? "",
        Number(from.suggested ?? 0),
        intoId,
      );
    // As in nameVoice: nothing is learnt of someone with a typed name that is no guest.
    if (takes && from.memberId === null && from.guestId === null && from.name)
      d.prepare("DELETE FROM voice_print WHERE voiceId=?").run(intoId);
    // Notes of a stopped summary name the speakers as they were; the notes are written again. Corrections stay.
    d.prepare("DELETE FROM summary_part WHERE meetingId=? AND n<?").run(Number(from.meetingId), FIX_FROM);
    // Last: the lines of this voice would go with it.
    d.prepare("DELETE FROM voice WHERE id=?").run(fromId);
    // A guest left with no voice and no task goes, as in nameVoice: a merged-away typo leaves nothing behind.
    for (const g of [from.guestId, takes ? into.guestId : null]) {
      if (g !== null && g !== undefined) dropGuestIfUnused(d, Number(g));
    }
    return true;
  });
}

export function addPoint(
  meetingId: number,
  kind: PointKind,
  text: string,
  voiceId: number | null = null,
  member: Member | null = null,
  /** A guest owns by name alone: they have no member id. */
  guest: { name: string } | null = null,
  /** The transcript line it was taken from. */
  line: number | null = null,
): number {
  const r = db()
    .prepare("INSERT INTO meeting_point (meetingId, kind, text, voiceId, memberId, owner, line) VALUES (?,?,?,?,?,?,?)")
    .run(meetingId, kind, text, voiceId, member?.id ?? null, member?.name ?? guest?.name ?? "", line);
  return Number(r.lastInsertRowid);
}
/** False when no point has that id, so an old page can be told so. */
export function setPointDone(id: number, done: boolean): boolean {
  return Number(db().prepare("UPDATE meeting_point SET done=? WHERE id=?").run(Number(done), id).changes) > 0;
}
export function deletePoint(id: number): boolean {
  return Number(db().prepare("DELETE FROM meeting_point WHERE id=?").run(id).changes) > 0;
}

/** Whose a point is, read as the meeting pages read it (mine.ts). A voice with no confirmed name gives nobody. */
function bucketOfPoint(p: Pick<MeetingPoint, "memberId" | "owner" | "mine" | "voiceId">): Bucket {
  const voice =
    p.voiceId === null
      ? undefined
      : all<{ memberId: number | null; name: string; suggested: number }>(
          "SELECT memberId, name, suggested FROM voice WHERE id=?",
          p.voiceId,
        )[0];
  return bucketOf(p, assigneeOf(p, voice), leadOf(getSettings().me, listMembers()));
}

type Original = NonNullable<MeetingPoint["original"]>;
/**
 * A point Troop wrote keeps what it said the first time a person changes it. Later changes leave that record alone,
 * and a point a person made has none.
 */
function keepOriginal(d: DatabaseSync, id: number) {
  const r = d
    .prepare("SELECT auto, original, text, voiceId, memberId, owner, due FROM meeting_point WHERE id=?")
    .get(id);
  if (!r || r.original !== null || sourceOf({ auto: Number(r.auto) }) !== "ai") return;
  const before: Original = {
    text: String(r.text),
    voiceId: r.voiceId === null ? null : Number(r.voiceId),
    memberId: r.memberId === null ? null : Number(r.memberId),
    owner: String(r.owner),
    due: r.due === null ? null : String(r.due),
  };
  d.prepare("UPDATE meeting_point SET original=? WHERE id=?").run(JSON.stringify(before), id);
}
/** Back to the words Troop wrote, with its owner and due day too: the point is as it was, so its record goes. */
function clearOriginal(d: DatabaseSync, id: number, text: string) {
  const p = pointById(id);
  if (!p || !p.original || p.original.text !== text) return;
  const o = p.original;
  if (o.voiceId === p.voiceId && o.memberId === p.memberId && o.owner === p.owner && o.due === (p.due ?? null))
    d.prepare("UPDATE meeting_point SET original=NULL WHERE id=?").run(id);
}

/** False when no point has that id, or when a to-do nobody is down for would be checked: someone has to own it first. */
export function setPointState(id: number, state: PointState): boolean {
  const d = db();
  return tx(d, () => {
    const p = pointById(id);
    if (!p) return false;
    if (state === "checked" && p.kind === "todo" && bucketOfPoint(p) === "unassigned") return false;
    d.prepare("UPDATE meeting_point SET state=? WHERE id=?").run(state, id);
    return true;
  });
}

/** Whether the note saved from this decision is still in Knowledge, saying the same. */
export function savedNote(p: Pick<MeetingPoint, "noteId" | "text">): boolean {
  if (!p.noteId) return false;
  return listNotes().some((n) => n.id === p.noteId && n.text === p.text);
}

/** Saves a decision to Knowledge under the meeting's title, or takes that note out again. Never on sample data. */
export function saveDecision(id: number, on: boolean): boolean {
  if (getMode() !== "live") return false;
  const p = pointById(id);
  if (!p || p.kind !== "decision") return false;
  // A 1:1's words never reach Knowledge. Taking a note out still works.
  if (on && getMeeting(p.meetingId)?.kind === "oneonone") return false;
  const saved = savedNote(p);
  if (on && saved) return true;
  let noteId: number | null = null;
  if (on) noteId = addNote(getMeeting(p.meetingId)?.title ?? "", p.text);
  else if (saved && p.noteId) deleteNote(p.noteId);
  db()
    .prepare("UPDATE meeting_point SET noteId=?, state=? WHERE id=?")
    .run(noteId, on ? "checked" : "suggested", id);
  return true;
}

/** A question becomes a task with no owner, said on the same line. Undo opens the question again and keeps the task. */
export function turnIntoTask(id: number, on: boolean): boolean {
  const d = db();
  return tx(d, () => {
    const p = pointById(id);
    if (!p || p.kind !== "question") return false;
    d.prepare("UPDATE meeting_point SET state=? WHERE id=?").run(on ? "checked" : "suggested", id);
    const same = d.prepare(
      "SELECT 1 FROM meeting_point WHERE meetingId=? AND kind='todo' AND state <> 'dismissed' AND text=? AND line IS ?",
    );
    if (on && !same.get(p.meetingId, p.text, p.line))
      d.prepare("INSERT INTO meeting_point (meetingId, kind, text, line) VALUES (?, 'todo', ?, ?)").run(
        p.meetingId,
        p.text,
        p.line,
      );
    return true;
  });
}

/** Every removed point of a meeting comes back, unchecked. */
export function restorePoints(meetingId: number) {
  db().prepare("UPDATE meeting_point SET state='suggested' WHERE meetingId=? AND state='dismissed'").run(meetingId);
}

/**
 * The lead's words, due day and owner for a point. A due day or an owner is only for a to-do. False when the text is
 * empty, the due day is not a day, the voice is not of this meeting, the member is unknown, or no point has the id.
 * Saying the same again saves nothing.
 */
export function editPoint(
  id: number,
  edit: {
    text?: string;
    due?: string | null;
    who?: { voiceId: number | null; memberId: number | null; owner: string };
  },
): boolean {
  const d = db();
  return tx(d, () => {
    const p = pointById(id);
    if (!p) return false;
    if (p.kind !== "todo" && (edit.due !== undefined || edit.who !== undefined)) return false;
    const text = edit.text === undefined ? p.text : edit.text.trim();
    if (!text) return false;
    if (edit.due !== undefined && edit.due !== null && !isDay(edit.due)) return false;
    const due = edit.due === undefined ? (p.due ?? null) : edit.due;
    const who = edit.who ?? { voiceId: p.voiceId, memberId: p.memberId, owner: p.owner };
    if (edit.who) {
      const inMeeting = d.prepare("SELECT 1 FROM voice WHERE id=? AND meetingId=?");
      const voiceOk = who.voiceId === null || inMeeting.get(who.voiceId, p.meetingId);
      const memberOk = who.memberId === null || d.prepare("SELECT 1 FROM member WHERE id=?").get(who.memberId);
      if (!voiceOk || !memberOk) return false;
    }
    const whoChanged = who.voiceId !== p.voiceId || who.memberId !== p.memberId || who.owner !== p.owner;
    if (text === p.text && due === (p.due ?? null) && !whoChanged) return true;
    keepOriginal(d, id);
    // Someone named now: the "no owner" flag goes. A new owner also takes the lead's claim off the task.
    const named = bucketOfPoint({ ...who, mine: null }) !== "unassigned";
    const flag = whoChanged && named && p.flag === "no_owner" ? null : (p.flag ?? null);
    d.prepare(
      "UPDATE meeting_point SET text=?, due=?, voiceId=?, memberId=?, owner=?, flag=?, mine=CASE WHEN ? THEN NULL ELSE mine END WHERE id=?",
    ).run(text, due, who.voiceId, who.memberId, who.owner, flag, Number(whoChanged), id);
    const after = pointById(id);
    // A checked task that lost its owner is open again.
    if (whoChanged && after?.state === "checked" && after.kind === "todo" && bucketOfPoint(after) === "unassigned")
      d.prepare("UPDATE meeting_point SET state='suggested' WHERE id=?").run(id);
    return true;
  });
}

/** The lead's own summary. Trimmed; empty text is refused. Marked as edited only when the text really differs. */
export function editSummary(meetingId: number, text: string): boolean {
  const d = db();
  return tx(d, () => {
    const m = d.prepare("SELECT summary FROM meeting WHERE id=?").get(meetingId);
    const next = text.trim();
    if (!m || !next) return false;
    if (next !== String(m.summary))
      d.prepare("UPDATE meeting SET summary=?, summaryEdited=1 WHERE id=?").run(next, meetingId);
    return true;
  });
}

/* Calendar marks: a point that became a Google Calendar event keeps its mark and is never added twice. */
export type PointEvent = { pointId: number; eventId: string; url: string; at: string };
export const pointEvents = (meetingId: number) =>
  all<PointEvent>(
    "SELECT e.* FROM point_event e JOIN meeting_point p ON p.id = e.pointId WHERE p.meetingId=?",
    meetingId,
  );
export const pointEvent = (pointId: number) =>
  all<PointEvent>("SELECT * FROM point_event WHERE pointId=?", pointId)[0] ?? null;
/** The event id a point reserved before its Google call. Same id on every call, so a lost reply cannot add a second event. */
export function reserveEvent(pointId: number): string {
  const d = db();
  return tx(d, () => {
    const have = d.prepare("SELECT eventId FROM point_event WHERE pointId=?").get(pointId);
    if (have) return String(have.eventId);
    const eventId = randomBytes(16).toString("hex");
    d.prepare("INSERT INTO point_event (pointId, eventId) VALUES (?,?)").run(pointId, eventId);
    return eventId;
  });
}
export const pointById = (id: number) =>
  all<PointRow>("SELECT * FROM meeting_point WHERE id=?", id).map(point)[0] ?? null;
export function saveEventUrl(pointId: number, url: string, at: string) {
  db().prepare("UPDATE point_event SET url=?, at=? WHERE pointId=?").run(url, at, pointId);
}

/*
 * Jira marks. A row is written before the ticket is sent and gets its key once Jira answers, so nothing is created
 * twice. An empty key means the send got no answer.
 */
export type TaskMark = {
  pointId: number;
  /** The Jira label sent with the ticket, or "" when its type takes none. */
  label: string;
  project: string;
  summary: string;
  attemptedAt: string;
  key: string;
  url: string;
};
export const taskMarks = (meetingId: number, mode: Mode = getMode()) =>
  allIn<TaskMark>(
    mode,
    "SELECT t.* FROM jira_task t JOIN meeting_point p ON p.id = t.pointId WHERE p.meetingId=?",
    meetingId,
  );
export const taskMark = (pointId: number, mode: Mode = getMode()) =>
  allIn<TaskMark>(mode, "SELECT * FROM jira_task WHERE pointId=?", pointId)[0] ?? null;
/** False when the point already has a mark: someone else is sending it. */
export function reserveTask(mode: Mode, m: Omit<TaskMark, "key" | "url">): boolean {
  const d = db(mode);
  return tx(d, () => {
    if (d.prepare("SELECT 1 FROM jira_task WHERE pointId=?").get(m.pointId)) return false;
    d.prepare("INSERT INTO jira_task (pointId, label, project, summary, attemptedAt) VALUES (?,?,?,?,?)").run(
      m.pointId,
      m.label,
      m.project,
      m.summary,
      m.attemptedAt,
    );
    return true;
  });
}
/** Takes over an unanswered mark for one more send. False when another request took it first. */
export function claimRetry(
  mode: Mode,
  pointId: number,
  oldAttemptedAt: string,
  m: Omit<TaskMark, "pointId" | "key" | "url">,
): boolean {
  const done = db(mode)
    .prepare(
      "UPDATE jira_task SET label=?, project=?, summary=?, attemptedAt=? WHERE pointId=? AND attemptedAt=? AND key=''",
    )
    .run(m.label, m.project, m.summary, m.attemptedAt, pointId, oldAttemptedAt);
  return Number(done.changes) > 0;
}
export function saveTaskKey(mode: Mode, pointId: number, key: string, url: string) {
  db(mode).prepare("UPDATE jira_task SET key=?, url=? WHERE pointId=?").run(key, url, pointId);
}
/** Only an unanswered mark can be dropped. */
export function dropTask(mode: Mode, pointId: number) {
  db(mode).prepare("DELETE FROM jira_task WHERE pointId=? AND key=''").run(pointId);
}
/** A ticket just created, so it is seen before the next sync. */
export function addCreatedIssue(mode: Mode, issue: Issue) {
  upsert(db(mode), "issue", ["key"], [issue]);
}

/* The summary runs for a long time, so its progress lives here: a restart picks up where it stopped. */

export interface Job {
  meetingId: number;
  state: "running" | "failed";
  runner: string;
  total: number;
  message: string;
}
/** This process. A job marked running by another one died with it. */
const RUNNER = `${process.pid}-${Math.round(performance.timeOrigin)}`;

export type JobView = { state: "running" | "failed" | "stopped"; done: number; total: number; message: string };
export function jobView(meetingId: number): JobView | null {
  const job = all<Job>("SELECT * FROM summary_job WHERE meetingId=?", meetingId)[0];
  if (!job) return null;
  const done = all<{ n: number }>("SELECT COUNT(*) AS n FROM summary_part WHERE meetingId=?", meetingId)[0]?.n ?? 0;
  const state = job.state === "running" && job.runner !== RUNNER ? "stopped" : job.state;
  return { state, done, total: job.total, message: job.message };
}
/** One at a time, whichever data is on screen: two models at once would fill the computer's memory. */
export function runningJob(): number | null {
  for (const mode of [getMode(), getMode() === "demo" ? "live" : "demo"] as const) {
    const row = db(mode).prepare("SELECT meetingId FROM summary_job WHERE state='running' AND runner=?").get(RUNNER);
    if (row) return Number(row.meetingId);
  }
  return null;
}
export function startJob(mode: Mode, meetingId: number, total: number, fresh: boolean, stale: number[] = []) {
  const d = db(mode);
  tx(d, () => {
    if (fresh) d.prepare("DELETE FROM summary_part WHERE meetingId=? AND n<?").run(meetingId, FIX_FROM);
    const drop = d.prepare("DELETE FROM summary_part WHERE meetingId=? AND n=?");
    for (const n of stale) drop.run(meetingId, n);
    upsert(d, "summary_job", ["meetingId"], [{ meetingId, state: "running", runner: RUNNER, total, message: "" }]);
  });
}
export function stillRunning(mode: Mode, meetingId: number): boolean {
  const q = "SELECT 1 FROM summary_job WHERE meetingId=? AND state='running' AND runner=?";
  return !!db(mode).prepare(q).get(meetingId, RUNNER);
}
export function failJob(mode: Mode, meetingId: number, message: string) {
  db(mode).prepare("UPDATE summary_job SET state='failed', message=? WHERE meetingId=?").run(message, meetingId);
}
export function savedParts(mode: Mode, meetingId: number): Map<number, string> {
  const rows = db(mode).prepare("SELECT n, value FROM summary_part WHERE meetingId=?").all(meetingId);
  return new Map(rows.map((r) => [Number(r.n), String(r.value)]));
}
export function savePart(mode: Mode, meetingId: number, n: number, value: string) {
  upsert(db(mode), "summary_part", ["meetingId", "n"], [{ meetingId, n, value }]);
}
/** Points that left for the calendar or for Jira, answered or not. */
const SENT = "SELECT pointId FROM point_event WHERE url <> '' UNION SELECT pointId FROM jira_task";
const SAME_TASK_SKIPS = new Set(["a", "an", "the", "to", "את"]);
/**
 * Two tasks say the same when their words mostly match (at least 6 in 10 of all the words) and they name the same
 * numbers. Such tasks are both kept; only the later one is flagged.
 */
export function alike(a: string, b: string): boolean {
  const wordsOf = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .split(" ")
        .filter((w) => w && !SAME_TASK_SKIPS.has(w)),
    );
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const union = new Set([...x, ...y]).size;
  const shared = [...x].filter((w) => y.has(w)).length;
  const numbers = (s: Set<string>) =>
    [...s]
      .filter((w) => /\d/.test(w))
      .sort()
      .join(" ");
  return union > 0 && shared / union >= 0.6 && numbers(x) === numbers(y);
}
/** Replaces what an earlier summary wrote. Points added by hand or already ticked off stay. */
export function finishJob(
  mode: Mode,
  meetingId: number,
  result: {
    summary: string;
    missed: number;
    unwritten?: Meeting["unwritten"];
    /** True when some part's tasks could not be read: the list of tasks is then incomplete. */
    tasksUnread?: boolean;
    points: (Pick<MeetingPoint, "kind" | "text" | "voiceId" | "line"> &
      Partial<Pick<MeetingPoint, "memberId" | "owner" | "due" | "flag">>)[];
  },
) {
  const d = db(mode);
  tx(d, () => {
    d.prepare("UPDATE meeting SET summary=?, missed=?, unwritten=?, summaryEdited=0, tasksUnread=? WHERE id=?").run(
      result.summary,
      result.missed,
      result.unwritten ?? "",
      Number(result.tasksUnread === true),
      meetingId,
    );
    // A point sent to the calendar or to Jira stays with its mark, as a ticked one does. So does one the lead claimed,
    // checked, dismissed or edited.
    d.prepare(
      `DELETE FROM meeting_point WHERE meetingId=? AND auto=1 AND done=0 AND mine IS NULL AND id NOT IN (${SENT})
       AND state = 'suggested' AND original IS NULL`,
    ).run(meetingId);
    // A kept point stands for the words it had and the words Troop first wrote, so neither comes back as a copy.
    const has = new Set<string>();
    for (const r of d.prepare("SELECT kind, text, original FROM meeting_point WHERE meetingId=?").all(meetingId)) {
      has.add(`${r.kind}\n${r.text}`);
      const first = parseOriginal(r.original);
      if (first) has.add(`${r.kind}\n${first.text}`);
    }
    const add = d.prepare(
      // A member deleted while the summary was being written leaves the name, not a broken link.
      "INSERT INTO meeting_point (meetingId, kind, text, voiceId, line, memberId, owner, due, flag, duplicateOf, auto) VALUES (?,?,?,?,?,(SELECT id FROM member WHERE id=?),?,?,?,?,1)",
    );
    // The tasks kept, and the ones added now, so a new task alike to one of them is flagged against the earlier one.
    const tasks = d
      .prepare("SELECT id, text FROM meeting_point WHERE meetingId=? AND kind='todo' AND state <> 'dismissed'")
      .all(meetingId)
      .map((r) => ({ id: Number(r.id), text: String(r.text) }));
    for (const p of result.points) {
      // Same kind and text as a kept point: that one stands, so its mark is not lost to a copy.
      if (has.has(`${p.kind}\n${p.text}`)) continue;
      // A possible duplicate is never dropped: it is kept and flagged. That flag wins over "no owner".
      const twin = p.kind === "todo" ? tasks.find((t) => alike(t.text, p.text)) : undefined;
      const flag = twin ? "possible_duplicate" : (p.flag ?? null);
      const id = add.run(
        meetingId,
        p.kind,
        p.text,
        p.voiceId,
        p.line,
        p.memberId ?? null,
        p.owner ?? "",
        p.due ?? null,
        flag,
        twin?.id ?? null,
      ).lastInsertRowid;
      if (p.kind === "todo") tasks.push({ id: Number(id), text: p.text });
    }
    d.prepare("DELETE FROM summary_part WHERE meetingId=? AND n<?").run(meetingId, FIX_FROM);
    d.prepare("DELETE FROM summary_job WHERE meetingId=?").run(meetingId);
  });
}

/* Recordings. The sound itself is a file; see recording.ts. */

/** `recordedNow` is false for a sound file brought in: when it was recorded is not known. */
export function addRecording(m: About, people: number, recordedNow = true): number {
  const d = db();
  return tx(d, () => {
    const now = new Date();
    const time = recordedNow
      ? `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
      : "";
    const id = insertMeeting(d, { ...m, time });
    upsert(d, "recording", ["meetingId"], [{ meetingId: id, state: "recording", people }]);
    return id;
  });
}
export function getRecording(meetingId: number, mode: Mode = getMode()): Recording | null {
  const q = "SELECT * FROM recording WHERE meetingId=?";
  const r = allIn<Recording & { runner: string; summarise: number }>(mode, q, meetingId)[0];
  if (!r) return null;
  const { runner, summarise, ...rec } = r;
  if (r.state !== "working" || runner === RUNNER) return rec;
  return { ...rec, state: "failed", message: "Troop was closed before the transcript was finished." };
}
export function setRecording(mode: Mode, meetingId: number, patch: Partial<Omit<Recording, "meetingId">>) {
  const keys = Object.keys(patch) as (string & keyof typeof patch)[];
  db(mode)
    .prepare(`UPDATE recording SET runner=?, ${keys.map((k) => `"${k}"=?`)} WHERE meetingId=?`)
    .run(RUNNER, ...keys.map((k) => patch[k] ?? null), meetingId);
}
/** Whether the lead asked for the summary along with Stop. */
export function setSummarise(meetingId: number, on: boolean, mode: Mode = getMode()) {
  db(mode)
    .prepare("UPDATE recording SET summarise=? WHERE meetingId=?")
    .run(on ? 1 : 0, meetingId);
}
export const wantsSummary = (meetingId: number, mode: Mode = getMode()) =>
  !!db(mode).prepare("SELECT 1 FROM recording WHERE meetingId=? AND summarise=1").get(meetingId);

/** A moment the lead marked while recording, in seconds. The same second marked twice is one mark. */
export function addMark(meetingId: number, at: number, mode: Mode = getMode()) {
  db(mode).prepare("INSERT OR IGNORE INTO meeting_mark (meetingId, at) VALUES (?, ?)").run(meetingId, at);
}
export const listMarks = (meetingId: number, mode: Mode = getMode()): number[] =>
  allIn<{ at: number }>(mode, "SELECT at FROM meeting_mark WHERE meetingId=? ORDER BY at", meetingId).map((r) => r.at);

/** One at a time: each one keeps half of the processor busy. */
export const transcribing = (mode: Mode = getMode()) =>
  !!db(mode).prepare("SELECT 1 FROM recording WHERE state='working' AND runner=?").get(RUNNER);

/** Meetings whose recording has not been finished, in both data sets. */
export const openRecordings = (): { mode: Mode; id: number }[] =>
  (["demo", "live"] as const).flatMap((mode) =>
    db(mode)
      .prepare("SELECT meetingId FROM recording WHERE state='recording'")
      .all()
      .map((r) => ({ mode, id: Number(r.meetingId) })),
  );

/** Recordings of meetings dated on or after `since`, with the state the transcriber really has (see getRecording). */
export function recentRecordings(
  since: string,
  mode: Mode = getMode(),
): { meetingId: number; day: string; state: Recording["state"] }[] {
  return allIn<{ meetingId: number; day: string }>(
    mode,
    "SELECT r.meetingId, m.day FROM recording r JOIN meeting m ON m.id = r.meetingId WHERE m.day >= ?",
    since,
  ).flatMap(({ meetingId, day }) => {
    const state = getRecording(meetingId, mode)?.state;
    return state ? [{ meetingId, day, state }] : [];
  });
}

/** Unlike the first import, this can run again. What was written about the old transcript no longer fits the new one. */
export function saveTranscript(mode: Mode, meetingId: number, t: Transcript) {
  const d = db(mode);
  tx(d, () => {
    // The voices are replaced below, which unlinks their tasks: the owner moves onto the task first. Marked tasks too,
    // since they stay.
    const marked = `(meeting_point.auto = 0 OR meeting_point.mine IS NOT NULL OR meeting_point.id IN (${SENT})
      OR meeting_point.state <> 'suggested' OR meeting_point.original IS NOT NULL)`;
    d.prepare(
      `UPDATE meeting_point SET memberId = v.memberId, owner = v.name
       FROM voice v WHERE v.id = meeting_point.voiceId AND meeting_point.meetingId = ? AND ${marked} AND v.name <> '' AND v.suggested = 0
         AND meeting_point.memberId IS NULL AND meeting_point.owner = ''`,
    ).run(meetingId);
    // Read before the voices are replaced, so that writing again can still match this meeting's own names.
    const matches = match(t.prints ?? [], remembered(learnt(d)));
    // Without a match the transcript is written exactly as it came.
    const merged = matches.some((m) => m !== null) ? mergeSame(t, matches) : { transcript: t, matches };
    const ids = writeTranscript(d, meetingId, merged.transcript);
    const put = d.prepare("INSERT INTO voice_print (voiceId, model, print, seconds) VALUES (?,?,?,?)");
    merged.transcript.prints?.forEach((p, i) => {
      const voice = ids[i];
      if (p && voice !== undefined) put.run(voice, PRINT_MODEL, JSON.stringify(p.print), p.seconds);
    });
    // Suggested, not confirmed: the lead checks the name with one click. A negative match is a guest (see learnt).
    const suggestMember = d.prepare(
      "UPDATE voice SET memberId=?, guestId=NULL, name=(SELECT name FROM member WHERE id=?), suggested=1 WHERE id=?",
    );
    const suggestGuest = d.prepare(
      "UPDATE voice SET memberId=NULL, guestId=?, name=(SELECT name FROM guest WHERE id=?), suggested=1 WHERE id=?",
    );
    merged.matches.forEach((m, i) => {
      const voice = ids[i];
      if (m === null || voice === undefined) return;
      if (m < 0) suggestGuest.run(-m, -m, voice);
      else suggestMember.run(m, m, voice);
    });
    // A kept task keeps its link, but the line it was read from is an old one now: it points nowhere.
    d.prepare("UPDATE meeting_point SET line=NULL WHERE meetingId=?").run(meetingId);
    d.prepare(
      `DELETE FROM meeting_point WHERE meetingId=? AND auto=1 AND mine IS NULL AND id NOT IN (${SENT})
       AND state = 'suggested' AND original IS NULL`,
    ).run(meetingId);
    d.prepare("DELETE FROM summary_part WHERE meetingId=?").run(meetingId);
    d.prepare("DELETE FROM summary_job WHERE meetingId=?").run(meetingId);
    d.prepare("DELETE FROM word_undo WHERE meetingId=?").run(meetingId);
    // The topics were read from the old transcript, so they go with it.
    d.prepare("DELETE FROM meeting_topic WHERE meetingId=?").run(meetingId);
    d.prepare("UPDATE meeting SET summary='', missed=0, unwritten='', summaryEdited=0, tasksUnread=0 WHERE id=?").run(
      meetingId,
    );
    d.prepare("UPDATE recording SET state='done', message='' WHERE meetingId=?").run(meetingId);
  });
}
/** Warns of tasks that transcribing again keeps but leaves without an owner: their voice has no confirmed name. "" when none. */
export function ownerWarning(meetingId: number): string {
  const members = listMembers();
  // A task claimed with Mine is the lead's whatever its voice, so it loses nothing.
  const lead = leadOf(getSettings().me, members);
  const rows = all<Voice>(
    `SELECT v.* FROM meeting_point p JOIN voice v ON v.id = p.voiceId
     WHERE p.meetingId = ? AND p.kind = 'todo' AND p.state <> 'dismissed'
       AND (p.auto = 0 OR p.mine IS NOT NULL OR p.state = 'checked' OR p.original IS NOT NULL) AND (p.mine IS NOT 1 OR ?)
       AND p.memberId IS NULL AND p.owner = '' AND (v.name = '' OR v.suggested = 1) ORDER BY v.id, p.id`,
    meetingId,
    Number(!lead),
  );
  if (!rows.length) return "";
  const n = rows.length;
  const labels = [...new Set(rows.map((v) => voiceName(v, members)))];
  const many = labels.length > 1;
  return `${n === 1 ? "1 task loses its owner" : `${n} tasks lose their owner`}. Name or confirm ${many ? "these voices" : "this voice"} on the Summary tab first: ${labels.join(" · ")}.`;
}
/**
 * A line's new words. The words it had before stay as its original, unless the new words are those again, which clears it.
 * Parameters: the new text twice, the meeting, the line.
 */
const LINE_FIX =
  "UPDATE meeting_line SET originalText=CASE WHEN ? = COALESCE(originalText, text) THEN NULL ELSE COALESCE(originalText, text) END, text=? WHERE meetingId=? AND n=?";

/**
 * Changes words of lines. A note whose part holds a changed line was made from the old words, so it goes too.
 * `byPerson`: the lead's own fix, which keeps the first words. Without it, a model's correction: it leaves alone
 * any line the lead has fixed.
 */
export function fixLines(
  mode: Mode,
  meetingId: number,
  lines: { n: number; text: string }[],
  byPerson = false,
): number[] {
  const d = db(mode);
  const byLead = d.prepare(LINE_FIX);
  const byModel = d.prepare("UPDATE meeting_line SET text=? WHERE meetingId=? AND n=? AND originalText IS NULL");
  const drop = d.prepare(
    "DELETE FROM summary_part WHERE meetingId=? AND n<? AND n<=? AND json_extract(value,'$.to')>=? RETURNING n",
  );
  return tx(d, () =>
    lines.flatMap((l) => {
      const hit = byPerson ? byLead.run(l.text, l.text, meetingId, l.n) : byModel.run(l.text, meetingId, l.n);
      if (!Number(hit.changes)) return [];
      return drop.all(meetingId, FIX_FROM, l.n, l.n).map((r) => Number(r.n));
    }),
  );
}

/** The lead's fix of one line. False for no such line, or empty text. */
export function fixLine(meetingId: number, n: number, text: string): boolean {
  const next = text.trim();
  if (!next) return false;
  const d = db();
  if (!d.prepare("SELECT 1 FROM meeting_line WHERE meetingId=? AND n=?").get(meetingId, n)) return false;
  fixLines(getMode(), meetingId, [{ n, text: next }], true);
  return true;
}

/** The topics of a meeting, in the order they come in the recording. */
export const listTopics = (meetingId: number) =>
  all<Topic>("SELECT startSec, title FROM meeting_topic WHERE meetingId=? ORDER BY startSec", meetingId);
/**
 * Replaces the topics of a meeting. Blank titles, and starts that are negative or not finite, are skipped.
 */
export function setTopics(mode: Mode, meetingId: number, topics: Topic[]) {
  const d = db(mode);
  tx(d, () => {
    d.prepare("DELETE FROM meeting_topic WHERE meetingId=?").run(meetingId);
    const put = d.prepare("INSERT OR REPLACE INTO meeting_topic (meetingId, startSec, title) VALUES (?,?,?)");
    for (const t of topics) {
      const title = t.title.trim();
      if (!title || !Number.isFinite(t.startSec) || t.startSec < 0) continue;
      put.run(meetingId, t.startSec, title);
    }
  });
}

/* Team words: a mistake the transcript makes, and its right spelling. Kept on this computer, one list per data set. */

const teamRows = (d: DatabaseSync): TeamWord[] =>
  d
    .prepare("SELECT id, heard, word FROM team_word ORDER BY id")
    .all()
    .map((r) => ({ id: Number(r.id), heard: String(r.heard), word: String(r.word) }));
function teamPairs(d: DatabaseSync) {
  return teamRows(d).map(({ heard, word }) => ({ heard, word }));
}
export const listTeamWords = (mode: Mode = getMode()): TeamWord[] =>
  allIn<TeamWord>(mode, "SELECT id, heard, word FROM team_word ORDER BY id DESC");

/**
 * An entry is unique by its heard word, ignoring case; one with none is unique by its spelling.
 * Returns the id saved, or null when there is no entry with `id`.
 */
function saveWord(d: DatabaseSync, id: number | null, heard: string, word: string): number | null {
  const rows = teamRows(d);
  if (id !== null && !rows.some((r) => r.id === id)) return null;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const twin = (r: TeamWord) => (heard ? same(r.heard, heard) : !r.heard && same(r.word, word));
  // Saving an entry that is already listed updates that entry instead of adding a second one.
  const listed = id === null ? rows.find(twin) : undefined;
  const target = id ?? listed?.id ?? null;
  for (const r of rows) if (r.id !== target && twin(r)) d.prepare("DELETE FROM team_word WHERE id=?").run(r.id);
  let saved = target;
  // An entry matched by its heard word keeps that spelling; only an edit of the entry itself changes it.
  if (saved !== null)
    d.prepare("UPDATE team_word SET heard=?, word=? WHERE id=?").run(listed?.heard ?? heard, word, saved);
  else saved = Number(d.prepare("INSERT INTO team_word (heard, word) VALUES (?,?)").run(heard, word).lastInsertRowid);
  // The right spelling now replaces the mistake wherever it was the right spelling before.
  if (heard)
    for (const r of teamRows(d))
      if (r.id !== saved && r.word === heard) d.prepare("UPDATE team_word SET word=? WHERE id=?").run(word, r.id);
  // The rewrite can leave two entries with no heard word and the same spelling; the first one stays.
  const spelt = new Set<string>();
  for (const r of teamRows(d)) {
    if (r.heard) continue;
    if (spelt.has(r.word.toLowerCase())) d.prepare("DELETE FROM team_word WHERE id=?").run(r.id);
    else spelt.add(r.word.toLowerCase());
  }
  // A word heard as the right spelling is a correct word now, so its entry goes. An entry that only changes the case
  // of the same word (jira -> Jira, when saving gira -> Jira) is kept.
  for (const r of teamRows(d))
    if (r.id !== saved && r.heard && same(r.heard, word) && (r.heard === word || r.word !== word))
      d.prepare("DELETE FROM team_word WHERE id=?").run(r.id);
  return saved;
}
export function saveTeamWord(id: number | null, heard: string, word: string): number | null {
  const d = db();
  return tx(d, () => saveWord(d, id, heard, word));
}
/** False when no entry has the id. */
export function removeTeamWord(id: number): boolean {
  return Number(db().prepare("DELETE FROM team_word WHERE id=?").run(id).changes) > 0;
}

interface WordChange {
  table: "meeting" | "meeting_point" | "meeting_line";
  key: number;
  before: string;
  after: string;
}
/** What a word fix changed, so undo can put it back. `words` are the entries it changed, as they were; `added` are the ids it made. */
interface WordUndo {
  token: string;
  changes: WordChange[];
  words: TeamWord[];
  added: number[];
  /** summaryEdited before the fix. Absent in undo records made before it was kept. */
  edited?: number;
}

/**
 * Fixes a word in one meeting: its summary, points and lines. The pair is saved as a team word, and the notes written
 * from the old words go. Returns the token that undoes it, or null when the word is not in this meeting.
 */
export function fixWordInMeeting(meetingId: number, heard: string, word: string): string | null {
  const d = db();
  return tx(d, () => {
    const meeting = d.prepare("SELECT summary, summaryEdited FROM meeting WHERE id=?").get(meetingId);
    if (!meeting) return null;
    const pairs = [{ heard, word }];
    const changes: WordChange[] = [];
    const check = (table: WordChange["table"], key: number, before: string) => {
      const after = replaceWords(before, pairs);
      if (after !== before) changes.push({ table, key, before, after });
    };
    check("meeting", meetingId, String(meeting.summary));
    for (const p of d.prepare("SELECT id, text FROM meeting_point WHERE meetingId=?").all(meetingId))
      check("meeting_point", Number(p.id), String(p.text));
    for (const l of d.prepare("SELECT n, text FROM meeting_line WHERE meetingId=?").all(meetingId))
      check("meeting_line", Number(l.n), String(l.text));
    if (!changes.length) return null;
    for (const c of changes) {
      if (c.table === "meeting")
        d.prepare("UPDATE meeting SET summary=?, summaryEdited=1 WHERE id=?").run(c.after, c.key);
      else if (c.table === "meeting_point") {
        keepOriginal(d, c.key);
        d.prepare("UPDATE meeting_point SET text=? WHERE id=?").run(c.after, c.key);
      } else d.prepare(LINE_FIX).run(c.after, c.after, meetingId, c.key);
    }
    const before = teamRows(d);
    saveWord(d, null, heard, word);
    const after = teamRows(d);
    const words = before.filter((b) => {
      const a = after.find((x) => x.id === b.id);
      return !a || a.heard !== b.heard || a.word !== b.word;
    });
    const added = after.filter((a) => !before.some((b) => b.id === a.id)).map((a) => a.id);
    // Notes written from the old words are not right any more; corrections of the lines stay.
    d.prepare("DELETE FROM summary_part WHERE meetingId=? AND n<?").run(meetingId, FIX_FROM);
    const token = randomBytes(12).toString("hex");
    const undo: WordUndo = { token, changes, words, added, edited: Number(meeting.summaryEdited ?? 0) };
    upsert(d, "word_undo", ["meetingId"], [{ meetingId, data: JSON.stringify(undo) }]);
    return token;
  });
}

/** Undoes the last word fix of the meeting. Text the lead has edited since is kept. False when there is nothing to undo. */
export function undoWordFix(meetingId: number, token: string): boolean {
  const d = db();
  return tx(d, () => {
    const row = d.prepare("SELECT data FROM word_undo WHERE meetingId=?").get(meetingId);
    if (!row) return false;
    const undo = JSON.parse(String(row.data)) as WordUndo;
    if (undo.token !== token) return false;
    for (const c of undo.changes) {
      if (c.table === "meeting")
        d.prepare(
          "UPDATE meeting SET summary=?, summaryEdited=COALESCE(?, summaryEdited) WHERE id=? AND summary=?",
        ).run(c.before, undo.edited ?? null, meetingId, c.after);
      else if (c.table === "meeting_point") {
        const back = d.prepare("UPDATE meeting_point SET text=? WHERE id=? AND text=?").run(c.before, c.key, c.after);
        if (Number(back.changes)) clearOriginal(d, c.key, c.before);
      } else {
        const back = d
          .prepare("UPDATE meeting_line SET text=? WHERE meetingId=? AND n=? AND text=?")
          .run(c.before, meetingId, c.key, c.after);
        if (Number(back.changes))
          d.prepare("UPDATE meeting_line SET originalText=NULL WHERE meetingId=? AND n=? AND originalText=?").run(
            meetingId,
            c.key,
            c.before,
          );
      }
    }
    for (const id of undo.added) d.prepare("DELETE FROM team_word WHERE id=?").run(id);
    for (const w of undo.words) {
      if (d.prepare("SELECT 1 FROM team_word WHERE id=?").get(w.id))
        d.prepare("UPDATE team_word SET heard=?, word=? WHERE id=?").run(w.heard, w.word, w.id);
      else d.prepare("INSERT INTO team_word (id, heard, word) VALUES (?,?,?)").run(w.id, w.heard, w.word);
    }
    d.prepare("DELETE FROM word_undo WHERE meetingId=?").run(meetingId);
    d.prepare("DELETE FROM summary_part WHERE meetingId=? AND n<?").run(meetingId, FIX_FROM);
    return true;
  });
}
