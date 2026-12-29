/** Kept passages of listening, in SQLite. Live data only: sample data never listens, so it never has notes. */

import { toDay } from "../dates";
import { allIn, db } from "../db";
import { RECORDED } from "../meetings/recording";
import type { MeetingKind } from "../types";

export type Note = { id: number; day: string; at: number; topic: string; text: string };

/** Newest first. A plain list: searching it in the page is quick even with a thousand notes. */
export const listNotes = (): Note[] =>
  allIn<Note>(RECORDED, "SELECT id, day, at, topic, text FROM knowledge ORDER BY at DESC, id DESC");

export function addNote(topic: string, text: string, at: number = Date.now()): number {
  // SQLite numbers the row itself.
  const result = db(RECORDED)
    .prepare("INSERT INTO knowledge (day, at, topic, text) VALUES (?,?,?,?)")
    .run(toDay(new Date(at)), at, topic, text);
  return Number(result.lastInsertRowid);
}

/** A meeting decision that was saved as a note, with the transcript line it was taken from, if any. */
export type Saved = {
  noteId: number;
  text: string;
  meetingId: number;
  line: number | null;
  title: string;
  kind: MeetingKind;
  at: number | null;
  quote: string | null;
};

/** Every saved decision in one query, so a long list asks nothing per note about its meeting. */
export const listSaved = (): Saved[] =>
  allIn<Saved>(
    RECORDED,
    `SELECT p.noteId, p.text, p.meetingId, p.line, m.title, m.kind, l.at, l.text AS quote FROM meeting_point p
     JOIN meeting m ON m.id = p.meetingId LEFT JOIN meeting_line l ON l.meetingId = p.meetingId AND l.n = p.line
     WHERE p.noteId IS NOT NULL`,
  );

/** False when no note has the id. */
export function deleteNote(id: number): boolean {
  return Number(db(RECORDED).prepare("DELETE FROM knowledge WHERE id=?").run(id).changes) > 0;
}

/** Deletes the notes made at or after `since` (ms since the epoch). Older ones stay. */
export function deleteSince(since: number): number {
  return Number(db(RECORDED).prepare("DELETE FROM knowledge WHERE at >= ?").run(since).changes);
}
