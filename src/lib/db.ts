import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { seedDemo, seedEpics, seedReviewActivity } from "./demo";
import { withHebrewHolidays } from "./hebrew-holidays";
import { seedMeeting } from "./meetings/sample";
import { memberName } from "./member-name";
import { reviewClock } from "./metrics";
import { foldName, tidyName } from "./names";
import { SAMPLE_HREF } from "./sample-link";
import type {
  DirectoryUser,
  Epic,
  EpicTicket,
  Holiday,
  Issue,
  Member,
  Note,
  PresenceEntry,
  PresenceStatus,
  PullActivity,
  PullRequest,
  SecretName,
  Settings,
  Snapshot,
  Sprint,
  SyncRun,
  Transition,
} from "./types";

export const DIR = process.env.MUSTER_DATA_DIR ?? join(/*turbopackIgnore: true*/ process.cwd(), "data");

/** Sample data lives in its own file, so it can never mix with real data. */
export type Mode = "demo" | "live";
export function getMode(): Mode {
  const f = join(DIR, "mode");
  return existsSync(f) && readFileSync(f, "utf8").trim() === "live" ? "live" : "demo";
}
export function setMode(mode: Mode) {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  writeFileSync(join(DIR, "mode"), mode);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS member (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', focus INTEGER NOT NULL DEFAULT 100, jiraAccountId TEXT UNIQUE, githubLogin TEXT UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS member_gone (id INTEGER PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS member_deleted AFTER DELETE ON member BEGIN INSERT OR IGNORE INTO member_gone VALUES (OLD.id); END;
CREATE TABLE IF NOT EXISTS presence (memberId INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE, day TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY (memberId, day));
CREATE TABLE IF NOT EXISTS note (id INTEGER PRIMARY KEY, memberId INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE, day TEXT NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS note_gone (id INTEGER PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS note_deleted AFTER DELETE ON note BEGIN INSERT OR IGNORE INTO note_gone VALUES (OLD.id); END;
CREATE TABLE IF NOT EXISTS holiday (day TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS issue (key TEXT PRIMARY KEY, summary TEXT, type TEXT, status TEXT, statusCategory TEXT, assigneeId TEXT, points REAL, createdAt TEXT, resolvedAt TEXT, sprintId INTEGER, url TEXT, updatedAt TEXT, estimate REAL, estimateText TEXT);
CREATE TABLE IF NOT EXISTS transition (issueKey TEXT NOT NULL REFERENCES issue(key) ON DELETE CASCADE, at TEXT NOT NULL, "from" TEXT NOT NULL, "to" TEXT NOT NULL, PRIMARY KEY (issueKey, at, "from", "to"));
CREATE TABLE IF NOT EXISTS epic (key TEXT PRIMARY KEY, summary TEXT, statusCategory TEXT, url TEXT);
CREATE TABLE IF NOT EXISTS epic_ticket (key TEXT PRIMARY KEY, epicKey TEXT NOT NULL REFERENCES epic(key) ON DELETE CASCADE, summary TEXT, status TEXT, statusCategory TEXT, finishedAt TEXT, url TEXT);
CREATE TABLE IF NOT EXISTS pull (id TEXT PRIMARY KEY, repo TEXT, number INTEGER, title TEXT, author TEXT, createdAt TEXT, firstReviewAt TEXT, mergedAt TEXT, closedAt TEXT, additions INTEGER, deletions INTEGER, draft INTEGER NOT NULL DEFAULT 0, issueKey TEXT, url TEXT);
CREATE TABLE IF NOT EXISTS pull_activity (pullId TEXT PRIMARY KEY REFERENCES pull(id) ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sprint (id INTEGER PRIMARY KEY, name TEXT, state TEXT, startAt TEXT, endAt TEXT, completedAt TEXT, clean INTEGER);
CREATE TABLE IF NOT EXISTS directory (source TEXT, id TEXT, name TEXT, PRIMARY KEY (source, id));
CREATE TABLE IF NOT EXISTS sync_run (id INTEGER PRIMARY KEY, source TEXT, finishedAt TEXT, ok INTEGER, message TEXT);
CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS secret (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meeting (id INTEGER PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', missed INTEGER NOT NULL DEFAULT 0, unwritten TEXT NOT NULL DEFAULT '', withId INTEGER REFERENCES member(id) ON DELETE SET NULL, withName TEXT NOT NULL DEFAULT '', time TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS meeting_gone (id INTEGER PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS meeting_deleted AFTER DELETE ON meeting BEGIN INSERT OR IGNORE INTO meeting_gone VALUES (OLD.id); END;
CREATE TABLE IF NOT EXISTS voice (id INTEGER PRIMARY KEY, meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, label TEXT NOT NULL, memberId INTEGER REFERENCES member(id) ON DELETE SET NULL, name TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS voice_meeting ON voice (meetingId);
CREATE TABLE IF NOT EXISTS voice_gone (id INTEGER PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS voice_deleted AFTER DELETE ON voice BEGIN INSERT OR IGNORE INTO voice_gone VALUES (OLD.id); END;
CREATE TABLE IF NOT EXISTS guest (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS voice_print (voiceId INTEGER PRIMARY KEY REFERENCES voice(id) ON DELETE CASCADE, model TEXT NOT NULL, print TEXT NOT NULL, seconds REAL NOT NULL);
CREATE TABLE IF NOT EXISTS meeting_line (meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, n INTEGER NOT NULL, voiceId INTEGER NOT NULL REFERENCES voice(id) ON DELETE CASCADE, at REAL, text TEXT NOT NULL, PRIMARY KEY (meetingId, n));
CREATE TABLE IF NOT EXISTS meeting_point (id INTEGER PRIMARY KEY, meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, kind TEXT NOT NULL, text TEXT NOT NULL, voiceId INTEGER REFERENCES voice(id) ON DELETE SET NULL, line INTEGER, auto INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS point_meeting ON meeting_point (meetingId);
CREATE TABLE IF NOT EXISTS meeting_topic (meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, startSec REAL NOT NULL, title TEXT NOT NULL, PRIMARY KEY (meetingId, startSec));
CREATE TABLE IF NOT EXISTS summary_job (meetingId INTEGER PRIMARY KEY REFERENCES meeting(id) ON DELETE CASCADE, state TEXT NOT NULL, runner TEXT NOT NULL, total INTEGER NOT NULL, message TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS summary_part (meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, n INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY (meetingId, n));
CREATE TABLE IF NOT EXISTS recording (meetingId INTEGER PRIMARY KEY REFERENCES meeting(id) ON DELETE CASCADE, state TEXT NOT NULL, people INTEGER NOT NULL DEFAULT 0, runner TEXT NOT NULL DEFAULT '', stage TEXT NOT NULL DEFAULT '', share REAL NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS meeting_mark (meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, at REAL NOT NULL, PRIMARY KEY (meetingId, at));
CREATE TABLE IF NOT EXISTS point_event (pointId INTEGER PRIMARY KEY REFERENCES meeting_point(id) ON DELETE CASCADE, eventId TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', at TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS jira_task (pointId INTEGER PRIMARY KEY REFERENCES meeting_point(id) ON DELETE CASCADE, label TEXT, project TEXT, summary TEXT, attemptedAt TEXT, key TEXT DEFAULT '', url TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS team_word (id INTEGER PRIMARY KEY AUTOINCREMENT, heard TEXT NOT NULL DEFAULT '', word TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS word_undo (meetingId INTEGER PRIMARY KEY REFERENCES meeting(id) ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS knowledge (id INTEGER PRIMARY KEY, day TEXT NOT NULL, at INTEGER NOT NULL, topic TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS brain_note (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, meetingId INTEGER NOT NULL, meeting TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, line INTEGER, speaker TEXT, quote TEXT NOT NULL, at REAL, replaces INTEGER, status TEXT NOT NULL DEFAULT 'proposed', repo TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '', pushedAt TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS brain_run (meetingId INTEGER PRIMARY KEY REFERENCES meeting(id) ON DELETE CASCADE, model TEXT NOT NULL, message TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS meeting_brain AFTER DELETE ON meeting BEGIN DELETE FROM brain_note WHERE meetingId = OLD.id AND status <> 'approved'; END;
`;

const open = new Map<string, DatabaseSync>();
export function db(mode: Mode = getMode()): DatabaseSync {
  const file = join(DIR, mode === "demo" ? "demo.db" : "muster.db");
  let d = open.get(file);
  if (!d) {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    d = new DatabaseSync(file);
    chmodSync(file, 0o600); // holds API tokens and personal absence data
    // Deleted voice prints are overwritten on disk, so they cannot be read back from the file.
    d.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;");
    const hadMeetings = !!d.prepare("SELECT 1 FROM sqlite_master WHERE name='meeting'").get();
    d.exec(SCHEMA);
    addGroupColumn(d);
    addPointOwnerColumns(d);
    pointIdsNeverReused(d);
    addMomentColumns(d);
    addSprintCompletedColumn(d);
    addSprintCleanColumn(d);
    addIssueUpdatedColumn(d);
    addIssueEstimateColumns(d);
    addVoiceSuggestedColumn(d);
    addVoiceGuestColumn(d);
    addMeetingUnwrittenColumn(d);
    addMeetingWithColumns(d);
    addBrainLineColumn(d);
    addSummariseColumn(d);
    // Merges made by an earlier version left prints on voices with a typed name: nothing is learnt of those people.
    // A guest's voice keeps its print: it is learnt for that guest.
    d.exec(
      "DELETE FROM voice_print WHERE voiceId IN (SELECT id FROM voice WHERE memberId IS NULL AND guestId IS NULL AND name <> '')",
    );
    open.set(file, d);
    if (mode === "demo") {
      // A const keeps the narrowed type inside the closure below.
      const conn: DatabaseSync = d;
      seedIfEmpty(conn);
      if (!hadMeetings) addSampleMeeting(conn);
      // Sample files made before review activity existed, or before its files and check counts were kept, get it
      // again: seed unless some stored activity already has files. Seeding overwrites the stored activity.
      if (!conn.prepare(`SELECT 1 FROM pull_activity WHERE data LIKE '%"files":%' LIMIT 1`).get())
        tx(conn, () => seedReviewActivity(conn));
      if (!conn.prepare("SELECT 1 FROM epic LIMIT 1").get()) tx(conn, () => seedEpics(conn));
    }
  }
  return d;
}

/** Files made before groups existed get the column; new and old files take the same path. */
function addGroupColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(member)").all();
    if (!cols.some((c) => c.name === "groupName"))
      d.exec("ALTER TABLE member ADD COLUMN groupName TEXT NOT NULL DEFAULT ''");
  });
}

/** Tasks given to a team member: the name stays after the person is deleted, as a voice's does. */
function addPointOwnerColumns(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(meeting_point)").all();
    if (!cols.some((c) => c.name === "memberId"))
      d.exec("ALTER TABLE meeting_point ADD COLUMN memberId INTEGER REFERENCES member(id) ON DELETE SET NULL");
    if (!cols.some((c) => c.name === "owner"))
      d.exec("ALTER TABLE meeting_point ADD COLUMN owner TEXT NOT NULL DEFAULT ''");
    // The lead's own claim: 1 mine, 0 not mine, NULL automatic. Points made before claims existed stay automatic.
    if (!cols.some((c) => c.name === "mine")) d.exec("ALTER TABLE meeting_point ADD COLUMN mine INTEGER");
  });
}

/**
 * A point's id is never given out again, so a page opened before a point was deleted cannot name the point that
 * replaces it. Plain INTEGER PRIMARY KEY reuses the highest id after a delete; AUTOINCREMENT does not.
 */
function pointIdsNeverReused(d: DatabaseSync) {
  tx(d, () => {
    const sql = d.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='meeting_point'").get()?.sql;
    if (typeof sql !== "string" || /AUTOINCREMENT/i.test(sql)) return;
    const next = sql
      .replace(/^CREATE TABLE meeting_point\b/, "CREATE TABLE meeting_point_new")
      .replace(/\bid INTEGER PRIMARY KEY\b/, "id INTEGER PRIMARY KEY AUTOINCREMENT");
    d.exec(next);
    d.exec("INSERT INTO meeting_point_new SELECT * FROM meeting_point");
    d.exec("DROP TABLE meeting_point");
    d.exec("ALTER TABLE meeting_point_new RENAME TO meeting_point");
    d.exec("CREATE INDEX IF NOT EXISTS point_meeting ON meeting_point (meetingId)");
  });
}

/**
 * Points, meetings and lines made before the meeting data of v2 get the columns. Nothing is invented for them: their
 * points start as suggestions with no due day, flag, duplicate or original, and no summary counts as edited.
 */
function addMomentColumns(d: DatabaseSync) {
  tx(d, () => {
    const points = d.prepare("PRAGMA table_info(meeting_point)").all();
    const has = (cols: Record<string, unknown>[], name: string) => cols.some((c) => c.name === name);
    if (!has(points, "state")) d.exec("ALTER TABLE meeting_point ADD COLUMN state TEXT NOT NULL DEFAULT 'suggested'");
    if (!has(points, "due")) d.exec("ALTER TABLE meeting_point ADD COLUMN due TEXT");
    if (!has(points, "flag")) d.exec("ALTER TABLE meeting_point ADD COLUMN flag TEXT");
    if (!has(points, "duplicateOf"))
      d.exec(
        "ALTER TABLE meeting_point ADD COLUMN duplicateOf INTEGER REFERENCES meeting_point(id) ON DELETE SET NULL",
      );
    if (!has(points, "original")) d.exec("ALTER TABLE meeting_point ADD COLUMN original TEXT");
    // The Knowledge note saved from a decision.
    if (!has(points, "noteId")) d.exec("ALTER TABLE meeting_point ADD COLUMN noteId INTEGER");
    const meetings = d.prepare("PRAGMA table_info(meeting)").all();
    if (!has(meetings, "summaryEdited"))
      d.exec("ALTER TABLE meeting ADD COLUMN summaryEdited INTEGER NOT NULL DEFAULT 0");
    if (!has(meetings, "tasksUnread")) d.exec("ALTER TABLE meeting ADD COLUMN tasksUnread INTEGER NOT NULL DEFAULT 0");
    // When a recording started, HH:MM. Older meetings and imported files have none: it is never guessed.
    if (!has(meetings, "time")) d.exec("ALTER TABLE meeting ADD COLUMN time TEXT NOT NULL DEFAULT ''");
    const lines = d.prepare("PRAGMA table_info(meeting_line)").all();
    if (!has(lines, "originalText")) d.exec("ALTER TABLE meeting_line ADD COLUMN originalText TEXT");
    // SQLite gives a deleted note's id out again, so no point may keep naming it.
    d.exec(
      "CREATE TRIGGER IF NOT EXISTS knowledge_gone AFTER DELETE ON knowledge BEGIN UPDATE meeting_point SET noteId = NULL WHERE noteId = OLD.id; END",
    );
  });
}

/** Sprints synced before completion dates were kept get the column; the next sync fills it. */
function addSprintCompletedColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(sprint)").all();
    if (!cols.some((c) => c.name === "completedAt")) d.exec("ALTER TABLE sprint ADD COLUMN completedAt TEXT");
  });
}

/** Sprints synced before the clean check get the column; it stays null until the next sync sets it. */
function addSprintCleanColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(sprint)").all();
    if (!cols.some((c) => c.name === "clean")) d.exec("ALTER TABLE sprint ADD COLUMN clean INTEGER");
  });
}

/** Tickets synced before the update time was kept get the column; it stays null until the next sync fills it. */
function addIssueUpdatedColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(issue)").all();
    if (!cols.some((c) => c.name === "updatedAt")) d.exec("ALTER TABLE issue ADD COLUMN updatedAt TEXT");
  });
}

/** Tickets synced before the team's estimate field was read get the columns; the next sync fills them. */
function addIssueEstimateColumns(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(issue)").all();
    if (!cols.some((c) => c.name === "estimate")) d.exec("ALTER TABLE issue ADD COLUMN estimate REAL");
    if (!cols.some((c) => c.name === "estimateText")) d.exec("ALTER TABLE issue ADD COLUMN estimateText TEXT");
  });
}

/** Voices made before suggestions existed get the column; none of them is a suggestion. */
function addVoiceSuggestedColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(voice)").all();
    if (!cols.some((c) => c.name === "suggested"))
      d.exec("ALTER TABLE voice ADD COLUMN suggested INTEGER NOT NULL DEFAULT 0");
  });
}

export { foldName, tidyName };
/** Folded names of the active team, namesakes' long names included. */
export function teamNames(d: DatabaseSync): Set<string> {
  const rows = d.prepare("SELECT id, name, role, active FROM member").all();
  const members = rows.map((r) => ({ id: Number(r.id), name: String(r.name), role: String(r.role) }));
  const names = new Set<string>();
  for (const [i, m] of members.entries()) {
    if (!rows[i]?.active) continue;
    names.add(foldName(m.name));
    names.add(foldName(memberName(m, members)));
  }
  return names;
}

/**
 * Voices made before guests existed get the column. Each typed name of someone outside the team becomes one guest,
 * once: a guest forgotten later must not come back, so this runs only while the column is missing.
 */
function addVoiceGuestColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(voice)").all();
    if (cols.some((c) => c.name === "guestId")) return;
    d.exec("ALTER TABLE voice ADD COLUMN guestId INTEGER REFERENCES guest(id) ON DELETE SET NULL");
    const team = teamNames(d);
    const guests = new Map<string, { id: number; name: string }>();
    const link = d.prepare("UPDATE voice SET guestId=?, name=? WHERE id=?");
    for (const v of d.prepare("SELECT id, name FROM voice WHERE memberId IS NULL AND name <> '' ORDER BY id").all()) {
      const key = foldName(String(v.name));
      if (team.has(key)) continue;
      let g = guests.get(key);
      if (!g) {
        const name = tidyName(String(v.name));
        g = { id: Number(d.prepare("INSERT INTO guest (name) VALUES (?)").run(name).lastInsertRowid), name };
        guests.set(key, g);
      }
      link.run(g.id, g.name, Number(v.id));
    }
  });
}

/** Meetings made before the mark existed get the column; none of them is marked. */
function addMeetingUnwrittenColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(meeting)").all();
    if (!cols.some((c) => c.name === "unwritten"))
      d.exec("ALTER TABLE meeting ADD COLUMN unwritten TEXT NOT NULL DEFAULT ''");
  });
}

/** Brain notes made before they named their line get the column; the speaker is read from that line from now on. */
function addBrainLineColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(brain_note)").all();
    if (!cols.some((c) => c.name === "line")) d.exec("ALTER TABLE brain_note ADD COLUMN line INTEGER");
  });
}

/** Recordings made before "Stop and summarize" get the column; none of them waits for a summary. */
function addSummariseColumn(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(recording)").all();
    if (!cols.some((c) => c.name === "summarise"))
      d.exec("ALTER TABLE recording ADD COLUMN summarise INTEGER NOT NULL DEFAULT 0");
  });
}

/** Meetings made before 1:1s existed get the columns; none of them is a 1:1. */
function addMeetingWithColumns(d: DatabaseSync) {
  tx(d, () => {
    const cols = d.prepare("PRAGMA table_info(meeting)").all();
    if (!cols.some((c) => c.name === "withId"))
      d.exec("ALTER TABLE meeting ADD COLUMN withId INTEGER REFERENCES member(id) ON DELETE SET NULL");
    if (!cols.some((c) => c.name === "withName"))
      d.exec("ALTER TABLE meeting ADD COLUMN withName TEXT NOT NULL DEFAULT ''");
  });
}

function seedIfEmpty(d: DatabaseSync) {
  tx(d, () => {
    if (!d.prepare("SELECT 1 FROM member LIMIT 1").get()) seedDemo(d);
  });
}

function addSampleMeeting(d: DatabaseSync) {
  tx(d, () => seedMeeting(d));
}

export function tx<T>(d: DatabaseSync, fn: () => T): T {
  d.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    d.exec("COMMIT");
    return r;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export type Val = string | number | null;
/** Insert-or-replace rows by primary key, keeping foreign-key children. */
export function upsert(d: DatabaseSync, table: string, pk: string[], rows: object[]) {
  const [head] = rows;
  if (!head) return;
  const cols = Object.keys(head);
  const q = (c: string) => `"${c}"`;
  const rest = cols.filter((c) => !pk.includes(c));
  const stmt = d.prepare(
    `INSERT INTO "${table}" (${cols.map(q)}) VALUES (${cols.map(() => "?")}) ON CONFLICT (${pk.map(q)}) ` +
      (rest.length ? `DO UPDATE SET ${rest.map((c) => `${q(c)}=excluded.${q(c)}`)}` : "DO NOTHING"),
  );
  for (const r of rows)
    stmt.run(
      ...cols.map((c) => {
        const v = (r as Record<string, unknown>)[c];
        return (typeof v === "boolean" ? Number(v) : (v ?? null)) as Val;
      }),
    );
}
/** `all`, on the data set named rather than the one on screen. */
// Spread: node:sqlite rows have a null prototype, which React refuses to pass to client components.
export const allIn = <T>(mode: Mode, sql: string, ...p: Val[]) =>
  db(mode)
    .prepare(sql)
    .all(...p)
    .map((r) => ({ ...r })) as T[];
export const all = <T>(sql: string, ...p: Val[]) => allIn<T>(getMode(), sql, ...p);

/* members */
export function listMembers(): Member[] {
  return all<Member>("SELECT * FROM member ORDER BY name").map((m) => ({ ...m, active: !!m.active }));
}
export function saveMember(m: Omit<Member, "id"> & { id?: number }): number {
  const v = [m.name, m.role, m.focus, m.jiraAccountId || null, m.githubLogin || null, Number(m.active), m.groupName];
  const d = db();
  if (m.id) {
    d.prepare(
      "UPDATE member SET name=?, role=?, focus=?, jiraAccountId=?, githubLogin=?, active=?, groupName=? WHERE id=?",
    ).run(...v, m.id);
    return m.id;
  }
  return tx(d, () => {
    // Above every member now and every one deleted before, so an old page never names the new member.
    const top = Number(
      d.prepare("SELECT MAX(id) AS m FROM (SELECT id FROM member UNION ALL SELECT id FROM member_gone)").get()?.m ?? 0,
    );
    const sql =
      "INSERT INTO member (id, name, role, focus, jiraAccountId, githubLogin, active, groupName) VALUES (?,?,?,?,?,?,?,?)";
    return Number(d.prepare(sql).run(top + 1, ...v).lastInsertRowid);
  });
}
/**
 * Their voice prints go with them, and names Troop suggested for them are taken back. A name the lead confirmed stays
 * as text, as it does for any deleted person.
 */
export function deleteMember(id: number) {
  const d = db();
  tx(d, () => {
    d.prepare("DELETE FROM voice_print WHERE voiceId IN (SELECT id FROM voice WHERE memberId=?)").run(id);
    d.prepare("UPDATE voice SET name='', memberId=NULL, suggested=0 WHERE memberId=? AND suggested=1").run(id);
    d.prepare("DELETE FROM member WHERE id=?").run(id);
  });
}

/* notes */
export function listNotes(memberId?: number): Note[] {
  const rows =
    memberId !== undefined
      ? all<Note>("SELECT * FROM note WHERE memberId=? ORDER BY done, id DESC", memberId)
      : all<Note>("SELECT * FROM note ORDER BY done, id DESC");
  return rows.map((n) => ({ ...n, done: !!n.done }));
}
export function addNote(memberId: number, day: string, text: string) {
  const d = db();
  tx(d, () => {
    // Above every note now and every one deleted before, so an old page never names a new note.
    const top = Number(
      d.prepare("SELECT MAX(id) AS m FROM (SELECT id FROM note UNION ALL SELECT id FROM note_gone)").get()?.m ?? 0,
    );
    d.prepare("INSERT INTO note (id, memberId, day, text) VALUES (?,?,?,?)").run(top + 1, memberId, day, text);
  });
}
/** False when no note has the id. */
export function setNoteDone(id: number, done: boolean): boolean {
  return Number(db().prepare("UPDATE note SET done=? WHERE id=?").run(Number(done), id).changes) > 0;
}
/** False when no note has the id. */
export function deleteNote(id: number): boolean {
  return Number(db().prepare("DELETE FROM note WHERE id=?").run(id).changes) > 0;
}

/* presence */
export function listPresence(from: string, to: string): PresenceEntry[] {
  return all("SELECT * FROM presence WHERE day BETWEEN ? AND ?", from, to);
}
/** status null clears the days. */
export function setPresence(cells: { memberId: number; day: string }[], status: PresenceStatus | null) {
  const d = db();
  tx(d, () => {
    if (status)
      upsert(
        d,
        "presence",
        ["memberId", "day"],
        cells.map((c) => ({ memberId: c.memberId, day: c.day, status })),
      );
    else {
      const s = d.prepare("DELETE FROM presence WHERE memberId=? AND day=?");
      for (const c of cells) s.run(c.memberId, c.day);
    }
  });
}
export function listHolidays(): Holiday[] {
  return all("SELECT * FROM holiday ORDER BY day");
}
export function setHoliday(day: string, name: string | null) {
  if (name) upsert(db(), "holiday", ["day"], [{ day, name }]);
  else db().prepare("DELETE FROM holiday WHERE day=?").run(day);
}

/* settings */
export const DEFAULT_SETTINGS: Settings = {
  workWeek: [1, 2, 3, 4, 5],
  devStatuses: ["In Progress", "In Development"],
  reviewStatuses: ["In Review", "Code Review"],
  doneStatuses: ["Done", "Closed"],
  blockedStatuses: ["Blocked"],
  historyDays: 90,
  jiraSite: "",
  jiraEmail: "",
  jiraProjects: [],
  jiraBoardId: null,
  estimateField: null,
  jiraFields: [],
  estimateReadId: null,
  githubHost: "github.com",
  githubAuth: "cli",
  githubRepos: [],
  hebrewHolidays: false,
  llmUrl: "",
  summaryModel: "",
  llmModel: "",
  wordsModel: "fast",
  liveWords: "live",
  googleClientId: "",
  taskHow: "",
  taskTitle: "{title}",
  taskBody: "{details}\n\n{meeting}, {date}",
  taskProject: "",
  taskType: "Task",
  taskLang: "meeting",
  brainRepo: "",
  brainHost: "",
  brainInternal: false,
};
export function getSettings(mode: Mode = getMode()): Settings {
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of allIn<{ key: string; value: string }>(mode, "SELECT * FROM setting")) s[r.key] = JSON.parse(r.value);
  return s as unknown as Settings;
}
export function saveSettings(patch: Partial<Settings>, mode?: Mode) {
  upsert(
    db(mode),
    "setting",
    ["key"],
    Object.entries(patch).map(([key, v]) => ({ key, value: JSON.stringify(v) })),
  );
}
/** Server-only. Never pass the value to a client component; use hasSecret for UI. */
export function getSecret(name: SecretName, mode?: Mode): string | null {
  return allIn<{ value: string }>(mode ?? getMode(), "SELECT value FROM secret WHERE name=?", name)[0]?.value ?? null;
}
export function hasSecret(name: SecretName, mode?: Mode): boolean {
  return getSecret(name, mode) !== null;
}
export function setSecret(name: SecretName, value: string | null, mode?: Mode) {
  if (value) upsert(db(mode), "secret", ["name"], [{ name, value }]);
  else db(mode).prepare("DELETE FROM secret WHERE name=?").run(name);
}

/* synced data */
export const listSprints = (): Sprint[] =>
  all<Omit<Sprint, "clean"> & { clean: number | null }>("SELECT * FROM sprint ORDER BY startAt").map((s) => ({
    ...s,
    clean: s.clean === null ? null : !!s.clean,
  }));
export const listDirectory = () => all<DirectoryUser>("SELECT * FROM directory ORDER BY name");
/** Sample data links nowhere outside Troop: its tickets and pull requests all open the sample dialog. */
function sampled<T extends { url: string }>(rows: T[]): T[] {
  return getMode() === "demo" ? rows.map((r) => ({ ...r, url: SAMPLE_HREF })) : rows;
}
export const listIssues = () => sampled(all<Issue>("SELECT * FROM issue"));
export function lastSyncs(): SyncRun[] {
  return all<SyncRun>("SELECT * FROM sync_run WHERE id IN (SELECT MAX(id) FROM sync_run GROUP BY source)").map((r) => ({
    ...r,
    ok: !!r.ok,
  }));
}
/** The last successful run per source: the data on screen was last good at that time. */
export function lastGoodSyncs(): SyncRun[] {
  return all<SyncRun>(
    "SELECT * FROM sync_run WHERE id IN (SELECT MAX(id) FROM sync_run WHERE ok=1 GROUP BY source)",
  ).map((r) => ({ ...r, ok: !!r.ok }));
}
/** Sources with the settings they need to sync. Sample data connects nothing. */
export function connectedSources(): SyncRun["source"][] {
  if (getMode() === "demo") return [];
  const s = getSettings();
  const out: SyncRun["source"][] = [];
  if (s.jiraSite && s.jiraEmail && s.jiraProjects.length && hasSecret("jiraToken")) out.push("jira");
  if (s.githubHost && s.githubRepos.length && (s.githubAuth === "cli" || hasSecret("githubToken"))) out.push("github");
  return out;
}
/** Syncing only concerns real data, so runs are recorded there even if the mode has changed meanwhile. */
export function recordSync(source: SyncRun["source"], ok: boolean, message: string) {
  db("live")
    .prepare("INSERT INTO sync_run (source, finishedAt, ok, message) VALUES (?,?,?,?)")
    .run(source, new Date().toISOString(), Number(ok), message);
}
/**
 * Each sync fetches the whole history window, so it replaces what was stored: issues that were
 * deleted, moved or belong to a project no longer configured disappear. Runs only after a full fetch.
 */
export function saveJira(data: {
  issues: Issue[];
  transitions: Transition[];
  sprints: Sprint[];
  users: DirectoryUser[];
  /** The history window the issues were fetched for. */
  historyDays?: number;
  /** Custom fields found at the sync, for the estimate field picker. */
  fields?: { id: string; name: string }[];
  /** The estimate field the issues' estimates were read from. */
  estimateReadId?: string | null;
  /** Epics and their child tickets. Kept apart from the issues; when given, the stored epics are replaced. */
  epics?: Epic[];
  epicTickets?: EpicTicket[];
}) {
  const d = db();
  tx(d, () => {
    d.exec("DELETE FROM issue; DELETE FROM sprint; DELETE FROM directory WHERE source='jira';"); // transitions cascade
    upsert(d, "issue", ["key"], data.issues);
    upsert(d, "transition", ["issueKey", "at", "from", "to"], data.transitions);
    upsert(d, "sprint", ["id"], data.sprints);
    upsert(d, "directory", ["source", "id"], data.users);
    if (data.historyDays !== undefined) saveSettings({ jiraSyncedDays: data.historyDays });
    if (data.fields !== undefined) saveSettings({ jiraFields: data.fields });
    if (data.estimateReadId !== undefined) saveSettings({ estimateReadId: data.estimateReadId });
    if (data.epics && data.epicTickets) {
      d.exec("DELETE FROM epic_ticket; DELETE FROM epic;");
      upsert(d, "epic", ["key"], data.epics);
      upsert(d, "epic_ticket", ["key"], data.epicTickets);
      saveSettings({ epicsSynced: true });
    }
  });
}
export const listEpics = () => sampled(all<Epic>("SELECT * FROM epic ORDER BY key"));
export const listEpicTickets = () => sampled(all<EpicTicket>("SELECT * FROM epic_ticket"));
/** Forgets every stored estimate, e.g. after the team picks another estimate field. */
export function clearEstimates() {
  db().prepare("UPDATE issue SET estimate=NULL, estimateText=NULL").run();
}
/** Review activity is kept as JSON: it is read whole, and only for the review figures. Deleting a pull removes its activity. */
export function saveGithub(data: {
  pulls: PullRequest[];
  users: DirectoryUser[];
  activity?: PullActivity[];
  /** The history window the pulls were fetched for. */
  historyDays?: number;
}) {
  const d = db();
  tx(d, () => {
    d.exec("DELETE FROM pull; DELETE FROM directory WHERE source='github';"); // pull_activity cascades
    // readyAt, clockFrom and neverReady come from the activity when the snapshot loads, not the pull table, so they are left out here.
    upsert(
      d,
      "pull",
      ["id"],
      data.pulls.map(({ readyAt: _readyAt, clockFrom: _clockFrom, neverReady: _neverReady, ...p }) => p),
    );
    upsert(d, "directory", ["source", "id"], data.users);
    upsert(
      d,
      "pull_activity",
      ["pullId"],
      (data.activity ?? []).map((a) => ({ pullId: a.pullId, data: JSON.stringify(a) })),
    );
    if (data.historyDays !== undefined) saveSettings({ githubSyncedDays: data.historyDays });
  });
}
export function listPullActivity(): PullActivity[] {
  return all<{ data: string }>("SELECT data FROM pull_activity").map((r) => JSON.parse(r.data) as PullActivity);
}
export function loadSnapshot(): Snapshot {
  const settings = getSettings();
  const manual = listHolidays();
  const activity = new Map(listPullActivity().map((a) => [a.pullId, a]));
  // Stored pull requests count only while GitHub is connected; they stay stored, so reconnecting shows them again.
  const github = getMode() === "demo" || connectedSources().includes("github");
  return {
    members: listMembers(),
    presence: all("SELECT * FROM presence"),
    holidays: settings.hebrewHolidays ? withHebrewHolidays(manual) : manual,
    issues: sampled(all<Issue>("SELECT * FROM issue")),
    transitions: all("SELECT * FROM transition ORDER BY at"),
    pulls: (github ? sampled(all<PullRequest>("SELECT * FROM pull")) : []).map((p) => {
      const a = activity.get(p.id);
      // Without activity there is no ready time, so the stored first review stands. A draft then was never ready.
      if (!a) return { ...p, draft: !!p.draft, ...(p.draft && !p.mergedAt && { neverReady: true }) };
      const { from, firstAt } = reviewClock(p, a);
      // A pull opened ready and turned back into a draft has redrafts, so it was ready once.
      const neverReady = !!p.draft && !p.mergedAt && !a.readyAt && !a.firstReadyAt && !a.redrafts?.length;
      return {
        ...p,
        draft: !!p.draft,
        readyAt: a.readyAt,
        clockFrom: from,
        firstReviewAt: firstAt,
        ...(neverReady && { neverReady: true }),
      };
    }),
    sprints: listSprints(),
    settings,
  };
}
