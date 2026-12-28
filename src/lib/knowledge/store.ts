/** Kept passages of listening, in SQLite. Live data only: sample data never listens, so it never has notes. */

import { toDay } from "../dates";
import { allIn, db, tx } from "../db";
import { RECORDED } from "../meetings/recording";

export type Note = { id: number; day: string; at: number; topic: string; text: string };

/** Newest first. A plain list: searching it in the page is quick even with a thousand notes. */
export const listNotes = (): Note[] =>
  allIn<Note>(RECORDED, "SELECT id, day, at, topic, text FROM knowledge ORDER BY at DESC, id DESC");

export function addNote(topic: string, text: string, at: number = Date.now()): number {
  const d = db(RECORDED);
  return tx(d, () => {
    // The next id after the highest one stored.
    const top = Number(d.prepare("SELECT MAX(id) AS m FROM knowledge").get()?.m ?? 0);
    d.prepare("INSERT INTO knowledge (id, day, at, topic, text) VALUES (?,?,?,?,?)").run(
      top + 1,
      toDay(new Date(at)),
      at,
      topic,
      text,
    );
    return top + 1;
  });
}

/** False when no note has the id. */
export function deleteNote(id: number): boolean {
  return Number(db(RECORDED).prepare("DELETE FROM knowledge WHERE id=?").run(id).changes) > 0;
}

/** Deletes the notes made at or after `since` (ms since the epoch). Older ones stay. */
export function deleteSince(since: number): number {
  return Number(db(RECORDED).prepare("DELETE FROM knowledge WHERE at >= ?").run(since).changes);
}
