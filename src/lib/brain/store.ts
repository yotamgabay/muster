/** The team brain's notes in SQLite, the only place with brain SQL. Every function takes the data set it works on. */
import { randomBytes } from "node:crypto";
import { allIn, db, type Mode, tx } from "../db";
import { memberName } from "../member-name";
import type { MeetingKind, MeetingLine } from "../types";

export type NoteKind = "decision" | "fact";

/** A proposed note, before it is stored. */
export type Draft = {
  kind: NoteKind;
  text: string;
  /** Number of the transcript line the note comes from. The speaker is read from that line when it is shown. */
  line: number | null;
  quote: string;
  at: number | null;
  /** Id of the recorded note this one overturns. */
  replaces: number | null;
};

export type BrainNote = Draft & {
  id: number;
  uid: string;
  meetingId: number;
  meeting: string;
  day: string;
  /** null = follow the voice, "" = unknown. */
  speaker: string | null;
  status: "proposed" | "approved" | "dismissed";
  repo: string;
  path: string;
  pushedAt: string;
  error: string;
};

/** A proposed note as the Knowledge page shows it. */
export type Card = BrainNote & {
  /** The shown speaker, "" when unknown. */
  who: string;
  /** Text of the note it replaces, "" when none. */
  old: string;
};

export type Run = { meetingId: number; model: string; message: string; title: string };

export function meetingInfo(mode: Mode, id: number): { title: string; day: string; kind: MeetingKind } | null {
  const rows = allIn<{ title: string; day: string; kind: MeetingKind }>(
    mode,
    "SELECT title, day, kind FROM meeting WHERE id=?",
    id,
  );
  return rows[0] ?? null;
}

export const listLines = (mode: Mode, meetingId: number) =>
  allIn<MeetingLine>(mode, "SELECT n, voiceId, at, text FROM meeting_line WHERE meetingId=? ORDER BY n", meetingId);

export const getNote = (mode: Mode, id: number): BrainNote | null =>
  allIn<BrainNote>(mode, "SELECT * FROM brain_note WHERE id=?", id)[0] ?? null;

/** The newest approved notes that belong to this repository, or are still on their way to it. */
export const recorded = (mode: Mode, repo: string, limit = 100) =>
  allIn<{ id: number; text: string }>(
    mode,
    "SELECT id, text FROM brain_note WHERE status='approved' AND (repo=? OR repo='') ORDER BY id DESC LIMIT ?",
    repo,
    limit,
  );

/** Texts of this meeting's notes the lead has already approved or dismissed. */
export function decidedTexts(mode: Mode, meetingId: number): string[] {
  const sql = "SELECT text FROM brain_note WHERE meetingId=? AND status<>'proposed'";
  return allIn<{ text: string }>(mode, sql, meetingId).map((r) => r.text);
}

/** The new drafts take the place of the meeting's waiting notes, and a failed run is forgotten. */
export function replaceProposed(mode: Mode, meetingId: number, drafts: Draft[]): void {
  const d = db(mode);
  tx(d, () => {
    const m = d.prepare("SELECT title, day FROM meeting WHERE id=?").get(meetingId);
    if (!m) return;
    d.prepare("DELETE FROM brain_note WHERE meetingId=? AND status='proposed'").run(meetingId);
    const add = d.prepare(
      "INSERT INTO brain_note (uid, meetingId, meeting, day, kind, text, line, quote, at, replaces) VALUES (?,?,?,?,?,?,?,?,?,?)",
    );
    for (const n of drafts)
      add.run(
        randomBytes(16).toString("hex"),
        meetingId,
        String(m.title),
        String(m.day),
        n.kind,
        n.text,
        n.line,
        n.quote,
        n.at,
        n.replaces,
      );
    d.prepare("DELETE FROM brain_run WHERE meetingId=?").run(meetingId);
  });
}

export function saveRun(mode: Mode, meetingId: number, model: string, message: string): void {
  db(mode)
    .prepare(
      `INSERT INTO brain_run (meetingId, model, message) SELECT id, ?2, ?3 FROM meeting WHERE id=?1
       ON CONFLICT (meetingId) DO UPDATE SET model=?2, message=?3`,
    )
    .run(meetingId, model, message);
}

export const getRun = (mode: Mode, meetingId: number) =>
  allIn<{ model: string }>(mode, "SELECT model FROM brain_run WHERE meetingId=?", meetingId)[0] ?? null;

export const listRuns = (mode: Mode) =>
  allIn<Run>(
    mode,
    `SELECT r.meetingId, r.model, r.message, m.title FROM brain_run r JOIN meeting m ON m.id = r.meetingId
     WHERE m.kind <> 'oneonone' ORDER BY r.meetingId DESC`,
  );

/**
 * Who a note says spoke: what the lead set, else the confirmed member or typed name of the voice that now holds the
 * note's line. A label such as "Speaker 1" or a suggested name is never used. "" = unknown.
 * The line is looked up by number and time, so a line that was moved or re-transcribed is not taken for another.
 */
export function shownSpeaker(mode: Mode, n: Pick<BrainNote, "speaker" | "line" | "at" | "meetingId">): string {
  if (n.speaker !== null) return n.speaker;
  if (n.line === null) return "";
  const v = allIn<{ memberId: number | null; name: string; suggested: number }>(
    mode,
    `SELECT v.memberId, v.name, v.suggested FROM meeting_line l JOIN voice v ON v.id = l.voiceId
     WHERE l.meetingId=? AND l.n=? AND l.at IS ?`,
    n.meetingId,
    n.line,
    n.at,
  )[0];
  if (!v || v.suggested) return "";
  const members = allIn<{ id: number; name: string; role: string }>(mode, "SELECT id, name, role FROM member");
  const m = members.find((x) => x.id === v.memberId);
  return (m && memberName(m, members)) || v.name;
}

/** Notes waiting for the lead, newest meeting first. A meeting that became a 1:1 shows none. */
export function listCards(mode: Mode): Card[] {
  return allIn<BrainNote>(
    mode,
    `SELECT * FROM brain_note WHERE status='proposed'
     AND meetingId NOT IN (SELECT id FROM meeting WHERE kind='oneonone') ORDER BY meetingId DESC, id`,
  ).map((n) => ({
    ...n,
    who: shownSpeaker(mode, n),
    old: n.replaces === null ? "" : (getNote(mode, n.replaces)?.text ?? ""),
  }));
}

export const countProposed = (mode: Mode, meetingId: number): number =>
  allIn<{ n: number }>(
    mode,
    `SELECT COUNT(*) AS n FROM brain_note WHERE meetingId=? AND status='proposed'
     AND meetingId NOT IN (SELECT id FROM meeting WHERE kind='oneonone')`,
    meetingId,
  )[0]?.n ?? 0;

const changed = (r: { changes: number | bigint }) => Number(r.changes) > 0;

/** The shown speaker is frozen into the row. Only a waiting note can be approved. */
export function approve(mode: Mode, id: number, speaker: string): boolean {
  const sql = "UPDATE brain_note SET status='approved', speaker=? WHERE id=? AND status='proposed'";
  return changed(db(mode).prepare(sql).run(speaker, id));
}

export function edit(mode: Mode, id: number, n: Pick<BrainNote, "text" | "speaker" | "replaces">): boolean {
  const sql = "UPDATE brain_note SET text=?, speaker=?, replaces=? WHERE id=? AND status='proposed'";
  return changed(db(mode).prepare(sql).run(n.text, n.speaker, n.replaces, id));
}

export function dismiss(mode: Mode, id: number): boolean {
  const sql = "UPDATE brain_note SET status='dismissed' WHERE id=? AND status='proposed'";
  return changed(db(mode).prepare(sql).run(id));
}

/** Every approved note, newest day first. A meeting that became a 1:1 shows none. */
export const listApproved = (mode: Mode) =>
  allIn<BrainNote>(
    mode,
    `SELECT * FROM brain_note WHERE status='approved'
     AND meetingId NOT IN (SELECT id FROM meeting WHERE kind='oneonone') ORDER BY day DESC, id DESC`,
  );

/** Approved notes not yet on GitHub, oldest first. */
export const unpushed = (mode: Mode) =>
  allIn<BrainNote>(mode, "SELECT * FROM brain_note WHERE status='approved' AND pushedAt='' ORDER BY id");

export function markPushed(mode: Mode, id: number, repo: string, path: string): void {
  db(mode)
    .prepare("UPDATE brain_note SET pushedAt=?, repo=?, path=?, error='' WHERE id=?")
    .run(new Date().toISOString(), repo, path, id);
}

export function markError(mode: Mode, id: number, error: string): void {
  db(mode).prepare("UPDATE brain_note SET error=? WHERE id=?").run(error, id);
}

export function remove(mode: Mode, id: number): void {
  db(mode).prepare("DELETE FROM brain_note WHERE id=?").run(id);
}
