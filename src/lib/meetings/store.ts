/** Meetings in SQLite. `mode` is passed where a long job must keep writing to the file it started in. */
import { all, db, getMode, type Mode, tx, upsert } from "../db";
import type { Meeting, MeetingKind, MeetingLine, MeetingPoint, Member, PointKind, Transcript, Voice } from "../types";

export const listMeetings = () => all<Meeting>("SELECT * FROM meeting ORDER BY day DESC, id DESC");
export const getMeeting = (id: number) => all<Meeting>("SELECT * FROM meeting WHERE id=?", id)[0] ?? null;
export const listVoices = (meetingId: number) =>
  all<Voice>("SELECT * FROM voice WHERE meetingId=? ORDER BY id", meetingId);
export const listLines = (meetingId: number) =>
  all<MeetingLine>("SELECT n, voiceId, at, text FROM meeting_line WHERE meetingId=? ORDER BY n", meetingId);

const point = (p: MeetingPoint): MeetingPoint => ({ ...p, auto: !!p.auto, done: !!p.done });
export const listPoints = (meetingId: number) =>
  all<MeetingPoint>("SELECT * FROM meeting_point WHERE meetingId=? ORDER BY done, id", meetingId).map(point);

export type OpenTodo = MeetingPoint & { title: string; day: string; who: string };
/** What meetings left to do and nobody has ticked off yet, oldest first. */
export const openTodos = () =>
  all<OpenTodo>(
    `SELECT p.*, m.title, m.day, COALESCE(mb.name, v.name, '') AS who FROM meeting_point p
     JOIN meeting m ON m.id = p.meetingId LEFT JOIN voice v ON v.id = p.voiceId LEFT JOIN member mb ON mb.id = v.memberId
     WHERE p.kind = 'todo' AND p.done = 0 ORDER BY m.day, p.id`,
  );

export type Hit = { meetingId: number; n: number; text: string; title: string; day: string };
export function searchLines(words: string, limit = 50): Hit[] {
  const like = `%${words.replace(/[\\%_]/g, "\\$&")}%`;
  return all<Hit>(
    `SELECT l.meetingId, l.n, l.text, m.title, m.day FROM meeting_line l JOIN meeting m ON m.id = l.meetingId
     WHERE l.text LIKE ? ESCAPE '\\' ORDER BY m.day DESC, m.id DESC, l.n LIMIT ?`,
    like,
    limit,
  );
}

export function addMeeting(m: { title: string; day: string; kind: MeetingKind }, t: Transcript): number {
  const d = db();
  return tx(d, () => {
    const id = Number(
      d
        .prepare("INSERT INTO meeting (title, day, kind, seconds) VALUES (?,?,?,?)")
        .run(m.title, m.day, m.kind, t.seconds).lastInsertRowid,
    );
    const voice = d.prepare("INSERT INTO voice (meetingId, label) VALUES (?,?)");
    const ids = t.voices.map((label) => Number(voice.run(id, label).lastInsertRowid));
    const line = d.prepare("INSERT INTO meeting_line (meetingId, n, voiceId, at, text) VALUES (?,?,?,?,?)");
    for (const [n, l] of t.lines.entries()) line.run(id, n + 1, ids[l.voice] ?? null, l.at, l.text);
    return id;
  });
}
export function deleteMeeting(id: number) {
  db().prepare("DELETE FROM meeting WHERE id=?").run(id);
}

/** The name is stored next to the link so the transcript still reads well after someone leaves the team. */
export function nameVoice(id: number, who: { member: Member } | { name: string }) {
  const [memberId, name] = "member" in who ? [who.member.id, who.member.name] : [null, who.name];
  db().prepare("UPDATE voice SET memberId=?, name=? WHERE id=?").run(memberId, name, id);
}
export function voiceName(v: Voice, members: Member[]): string {
  return members.find((m) => m.id === v.memberId)?.name || v.name || v.label || "Unknown voice";
}

export function addPoint(meetingId: number, kind: PointKind, text: string) {
  db().prepare("INSERT INTO meeting_point (meetingId, kind, text) VALUES (?,?,?)").run(meetingId, kind, text);
}
export function setPointDone(id: number, done: boolean) {
  db().prepare("UPDATE meeting_point SET done=? WHERE id=?").run(Number(done), id);
}
export function deletePoint(id: number) {
  db().prepare("DELETE FROM meeting_point WHERE id=?").run(id);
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
export function startJob(mode: Mode, meetingId: number, total: number, fresh: boolean) {
  const d = db(mode);
  tx(d, () => {
    if (fresh) d.prepare("DELETE FROM summary_part WHERE meetingId=?").run(meetingId);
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
/** Replaces what an earlier summary wrote. Points added by hand or already ticked off stay. */
export function finishJob(
  mode: Mode,
  meetingId: number,
  result: { summary: string; missed: number; points: Pick<MeetingPoint, "kind" | "text" | "voiceId" | "line">[] },
) {
  const d = db(mode);
  tx(d, () => {
    d.prepare("UPDATE meeting SET summary=?, missed=? WHERE id=?").run(result.summary, result.missed, meetingId);
    d.prepare("DELETE FROM meeting_point WHERE meetingId=? AND auto=1 AND done=0").run(meetingId);
    const add = d.prepare(
      "INSERT INTO meeting_point (meetingId, kind, text, voiceId, line, auto) VALUES (?,?,?,?,?,1)",
    );
    for (const p of result.points) add.run(meetingId, p.kind, p.text, p.voiceId, p.line);
    d.prepare("DELETE FROM summary_part WHERE meetingId=?").run(meetingId);
    d.prepare("DELETE FROM summary_job WHERE meetingId=?").run(meetingId);
  });
}
