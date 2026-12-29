import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, expect, it, vi } from "vitest";
import { reviewFigures } from "@/lib/reviews";
import type { ReviewFigures } from "@/lib/types";

const dir = mkdtempSync(join(tmpdir(), "muster-migrate-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("opens a muster.db from before groups with every row intact, and opening it again changes nothing", async () => {
  process.env.MUSTER_DATA_DIR = dir;
  const old = new DatabaseSync(join(dir, "muster.db"));
  old.exec(`
CREATE TABLE member (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', focus INTEGER NOT NULL DEFAULT 100, jiraAccountId TEXT UNIQUE, githubLogin TEXT UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE presence (memberId INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE, day TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY (memberId, day));
CREATE TABLE note (id INTEGER PRIMARY KEY, memberId INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE, day TEXT NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);
INSERT INTO member (id, name, role, focus, jiraAccountId, githubLogin, active) VALUES (1, 'Ana', 'Web', 80, 'j1', 'ana', 1);
INSERT INTO presence (memberId, day, status) VALUES (1, '2026-01-05', 'remote');
INSERT INTO note (id, memberId, day, text, done) VALUES (1, 1, '2026-01-05', 'Ask about leave', 0);
`);
  old.close();

  const db = await import("@/lib/db");
  db.setMode("live");
  const first = { members: db.listMembers(), presence: db.loadSnapshot().presence, notes: db.listNotes() };
  expect(first.members).toEqual([
    {
      id: 1,
      name: "Ana",
      role: "Web",
      groupName: "",
      focus: 80,
      jiraAccountId: "j1",
      githubLogin: "ana",
      active: true,
    },
  ]);
  expect(first.presence).toEqual([{ memberId: 1, day: "2026-01-05", status: "remote" }]);
  expect(first.notes).toEqual([{ id: 1, memberId: 1, day: "2026-01-05", text: "Ask about leave", done: false }]);

  vi.resetModules();
  const again = await import("@/lib/db");
  expect({ members: again.listMembers(), presence: again.loadSnapshot().presence, notes: again.listNotes() }).toEqual(
    first,
  );
  // Review activity is new: the table exists, and there is no activity until the next sync.
  expect(again.listPullActivity()).toEqual([]);
});

it("opens a database from before the estimate columns, with its tickets intact", async () => {
  const own = mkdtempSync(join(tmpdir(), "muster-estimate-"));
  process.env.MUSTER_DATA_DIR = own;
  const old = new DatabaseSync(join(own, "muster.db"));
  old.exec(`
CREATE TABLE issue (key TEXT PRIMARY KEY, summary TEXT, type TEXT, status TEXT, statusCategory TEXT, assigneeId TEXT, points REAL, createdAt TEXT, resolvedAt TEXT, sprintId INTEGER, url TEXT, updatedAt TEXT);
INSERT INTO issue (key, summary, points) VALUES ('WEB-1', 'Thing', 3);
`);
  old.close();

  vi.resetModules();
  const db = await import("@/lib/db");
  db.setMode("live");
  expect(db.loadSnapshot().issues[0]).toMatchObject({ key: "WEB-1", points: 3, estimate: null, estimateText: null });
  rmSync(own, { recursive: true, force: true });
  vi.resetModules();
});

it("gives a sample file from before review activity its sample activity, and keeps its pull requests", async () => {
  process.env.MUSTER_DATA_DIR = dir;
  const db = await import("@/lib/db");
  db.setMode("demo");
  const before = db.loadSnapshot().pulls;
  expect(before.length).toBeGreaterThan(0);
  const activity = db.listPullActivity();
  expect(activity.length).toBeGreaterThan(0);
  // The earliest sample review is at firstReviewAt, and every kind of figure has sample values.
  for (const p of before) {
    const times = activity
      .filter((a) => a.pullId === p.id)
      .flatMap((a) => a.reviews.map((r) => r.at))
      .sort();
    expect(times[0] ?? null, p.id).toBe(p.firstReviewAt);
  }
  const rows = reviewFigures(db.loadSnapshot(), activity, "2000-01-01", "2100-01-01");
  const total = (f: (r: ReviewFigures) => number) => rows.reduce((n, r) => n + f(r), 0);
  expect(total((r) => r.reviewsGiven)).toBeGreaterThan(0);
  expect(total((r) => r.response.n)).toBeGreaterThan(0);
  expect(total((r) => r.commentsGiven)).toBeGreaterThan(0);
  expect(total((r) => r.commentsReceived)).toBeGreaterThan(0);
  expect(total((r) => r.unanswered)).toBeGreaterThan(0);
  expect(total((r) => r.closed)).toBeGreaterThan(0);
  expect(total((r) => r.hours.reviewer)).toBeGreaterThan(0);
  expect(total((r) => r.hours.author)).toBeGreaterThan(0);
  expect(total((r) => r.hours.checks)).toBeGreaterThan(0);
  expect(total((r) => r.checksKnown)).toBeGreaterThan(0);
  expect(total((r) => r.rounds)).toBeGreaterThan(0);
  expect(total((r) => r.pullsWithChanges)).toBeGreaterThan(0);
  // Turn it back into a file from before the table existed.
  db.db("demo").exec("DROP TABLE pull_activity");

  vi.resetModules();
  const again = await import("@/lib/db");
  expect(again.loadSnapshot().pulls).toEqual(before);
  expect(again.listPullActivity().length).toBeGreaterThan(0);
});

it("opens a meeting_point table from before AUTOINCREMENT with its points intact, and never gives a deleted point's id out again", async () => {
  const pointsDir = mkdtempSync(join(tmpdir(), "muster-points-"));
  process.env.MUSTER_DATA_DIR = pointsDir;
  const old = new DatabaseSync(join(pointsDir, "muster.db"));
  old.exec(`
CREATE TABLE meeting (id INTEGER PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', missed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE member (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', focus INTEGER NOT NULL DEFAULT 100, jiraAccountId TEXT UNIQUE, githubLogin TEXT UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE voice (id INTEGER PRIMARY KEY, meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, label TEXT NOT NULL, memberId INTEGER REFERENCES member(id) ON DELETE SET NULL, name TEXT NOT NULL DEFAULT '');
CREATE TABLE meeting_point (id INTEGER PRIMARY KEY, meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, kind TEXT NOT NULL, text TEXT NOT NULL, voiceId INTEGER REFERENCES voice(id) ON DELETE SET NULL, line INTEGER, auto INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, memberId INTEGER REFERENCES member(id) ON DELETE SET NULL, owner TEXT NOT NULL DEFAULT '');
CREATE INDEX point_meeting ON meeting_point (meetingId);
INSERT INTO meeting (id, title, day, kind) VALUES (1, 'Retro', '2026-01-05', 'retro');
INSERT INTO meeting_point (id, meetingId, kind, text, auto, done, owner) VALUES (3, 1, 'todo', 'Add an alert', 1, 0, ''), (7, 1, 'todo', 'Ask Dana', 0, 1, 'Dana');
`);
  old.close();

  vi.resetModules();
  const db = await import("@/lib/db");
  const store = await import("@/lib/meetings/store");
  db.setMode("live");
  expect(store.listPoints(1).map((p) => [p.id, p.text, p.owner, p.done])).toEqual([
    [3, "Add an alert", "", false],
    [7, "Ask Dana", "Dana", true],
  ]);
  // Meetings from before the unwritten mark: none of them is marked.
  expect(store.getMeeting(1)?.unwritten).toBe("");
  store.deletePoint(7);
  store.addPoint(1, "todo", "Name a reviewer");
  const next = store.listPoints(1).find((p) => p.text === "Name a reviewer")!;
  expect(next.id).toBeGreaterThan(7);
  expect(store.setPointDone(7, true)).toBe(false);
  rmSync(pointsDir, { recursive: true, force: true });
});

it("makes guests of an old database's typed names once, and a forgotten one stays forgotten", async () => {
  vi.resetModules();
  const guestDir = mkdtempSync(join(tmpdir(), "muster-guest-"));
  process.env.MUSTER_DATA_DIR = guestDir;
  const old = new DatabaseSync(join(guestDir, "muster.db"));
  old.exec(`
CREATE TABLE meeting (id INTEGER PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', missed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE member (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', focus INTEGER NOT NULL DEFAULT 100, jiraAccountId TEXT UNIQUE, githubLogin TEXT UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE voice (id INTEGER PRIMARY KEY, meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, label TEXT NOT NULL, memberId INTEGER REFERENCES member(id) ON DELETE SET NULL, name TEXT NOT NULL DEFAULT '');
INSERT INTO meeting (id, title, day, kind) VALUES (1, 'Retro', '2026-01-05', 'retro');
INSERT INTO member (id, name) VALUES (1, 'Ana');
INSERT INTO voice (id, meetingId, label, name) VALUES (1, 1, 'S1', 'Dana Levi'), (2, 1, 'S2', 'dana  levi'), (3, 1, 'S3', 'ana'), (4, 1, 'S4', '');
`);
  old.close();

  const db = await import("@/lib/db");
  const store = await import("@/lib/meetings/store");
  db.setMode("live");
  const [guest, ...rest] = store.listGuests();
  expect(rest).toEqual([]);
  expect(guest).toMatchObject({ name: "Dana Levi", meetings: 1 });
  expect(store.listVoices(1).map((v) => [v.name, v.guestId])).toEqual([
    ["Dana Levi", guest!.id],
    ["Dana Levi", guest!.id],
    ["ana", null],
    ["", null],
  ]);
  store.forgetGuest(guest!.id);

  vi.resetModules();
  const again = await import("@/lib/meetings/store");
  expect(again.listGuests()).toEqual([]);
  rmSync(guestDir, { recursive: true, force: true });
});

it("opens a sprint table from before the clean check with its sprints intact, and saves the flag both ways", async () => {
  vi.resetModules();
  const cleanDir = mkdtempSync(join(tmpdir(), "muster-clean-"));
  process.env.MUSTER_DATA_DIR = cleanDir;
  const old = new DatabaseSync(join(cleanDir, "muster.db"));
  old.exec(`
CREATE TABLE sprint (id INTEGER PRIMARY KEY, name TEXT, state TEXT, startAt TEXT, endAt TEXT, completedAt TEXT);
INSERT INTO sprint (id, name, state, startAt, endAt, completedAt) VALUES (1, 'Sprint 1', 'closed', '2026-01-07T00:00:00.000Z', '2026-01-21T00:00:00.000Z', '2026-01-20T12:00:00.000Z');
`);
  old.close();

  const db = await import("@/lib/db");
  db.setMode("live");
  const [first] = db.listSprints();
  expect(first).toEqual({
    id: 1,
    name: "Sprint 1",
    state: "closed",
    startAt: "2026-01-07T00:00:00.000Z",
    endAt: "2026-01-21T00:00:00.000Z",
    completedAt: "2026-01-20T12:00:00.000Z",
    clean: null,
  });
  db.saveJira({
    issues: [],
    transitions: [],
    sprints: [
      { ...first!, clean: true },
      { id: 2, name: "Sprint 2", state: "active", startAt: null, endAt: null, completedAt: null, clean: false },
    ],
    users: [],
  });
  const saved = db
    .listSprints()
    .map((s) => [s.id, s.clean])
    .sort();
  expect(saved).toEqual([
    [1, true],
    [2, false],
  ]);
  rmSync(cleanDir, { recursive: true, force: true });
});

it("opens a ticket table from before the update time with its tickets intact, and keeps the update time once synced", async () => {
  vi.resetModules();
  const updatedDir = mkdtempSync(join(tmpdir(), "muster-updated-"));
  process.env.MUSTER_DATA_DIR = updatedDir;
  const old = new DatabaseSync(join(updatedDir, "muster.db"));
  old.exec(`
CREATE TABLE issue (key TEXT PRIMARY KEY, summary TEXT, type TEXT, status TEXT, statusCategory TEXT, assigneeId TEXT, points REAL, createdAt TEXT, resolvedAt TEXT, sprintId INTEGER, url TEXT);
INSERT INTO issue (key, summary, type, status, statusCategory, assigneeId, points, createdAt, resolvedAt, sprintId, url) VALUES ('ORB-1', 'Thing', 'Story', 'Blocked', 'doing', 'j1', 3, '2026-01-05T08:00:00.000Z', NULL, NULL, 'https://acme.atlassian.net/browse/ORB-1');
`);
  old.close();

  const db = await import("@/lib/db");
  db.setMode("live");
  expect(db.listIssues()).toEqual([
    {
      key: "ORB-1",
      summary: "Thing",
      type: "Story",
      status: "Blocked",
      statusCategory: "doing",
      assigneeId: "j1",
      points: 3,
      createdAt: "2026-01-05T08:00:00.000Z",
      resolvedAt: null,
      sprintId: null,
      url: "https://acme.atlassian.net/browse/ORB-1",
      updatedAt: null,
      // Estimate columns are new: a ticket from before them has none until the next sync.
      estimate: null,
      estimateText: null,
    },
  ]);
  db.saveJira({
    issues: [
      {
        key: "ORB-1",
        summary: "Thing",
        type: "Story",
        status: "Blocked",
        statusCategory: "doing",
        assigneeId: "j1",
        points: 3,
        createdAt: "2026-01-05T08:00:00.000Z",
        resolvedAt: null,
        sprintId: null,
        url: "https://acme.atlassian.net/browse/ORB-1",
        updatedAt: "2026-01-06T08:00:00.000Z",
      },
    ],
    transitions: [],
    sprints: [],
    users: [],
  });
  expect(db.listIssues()[0]?.updatedAt).toBe("2026-01-06T08:00:00.000Z");
  rmSync(updatedDir, { recursive: true, force: true });
});

it("opens meetings from before the meeting data with their points, lines and summary intact, and invents nothing", async () => {
  vi.resetModules();
  const momentDir = mkdtempSync(join(tmpdir(), "muster-moment-"));
  process.env.MUSTER_DATA_DIR = momentDir;
  const old = new DatabaseSync(join(momentDir, "muster.db"));
  old.exec(`
CREATE TABLE meeting (id INTEGER PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', missed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE member (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', focus INTEGER NOT NULL DEFAULT 100, jiraAccountId TEXT UNIQUE, githubLogin TEXT UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE voice (id INTEGER PRIMARY KEY, meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, label TEXT NOT NULL, memberId INTEGER REFERENCES member(id) ON DELETE SET NULL, name TEXT NOT NULL DEFAULT '');
CREATE TABLE meeting_line (meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, n INTEGER NOT NULL, voiceId INTEGER NOT NULL REFERENCES voice(id) ON DELETE CASCADE, at REAL, text TEXT NOT NULL, PRIMARY KEY (meetingId, n));
CREATE TABLE meeting_point (id INTEGER PRIMARY KEY, meetingId INTEGER NOT NULL REFERENCES meeting(id) ON DELETE CASCADE, kind TEXT NOT NULL, text TEXT NOT NULL, voiceId INTEGER REFERENCES voice(id) ON DELETE SET NULL, line INTEGER, auto INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, memberId INTEGER REFERENCES member(id) ON DELETE SET NULL, owner TEXT NOT NULL DEFAULT '', mine INTEGER);
CREATE INDEX point_meeting ON meeting_point (meetingId);
INSERT INTO meeting (id, title, day, kind, summary) VALUES (1, 'Retro', '2026-01-05', 'retro', 'We shipped.');
INSERT INTO member (id, name) VALUES (1, 'Ana');
INSERT INTO voice (id, meetingId, label, memberId, name) VALUES (1, 1, 'Speaker 1', 1, 'Ana');
INSERT INTO meeting_line (meetingId, n, voiceId, at, text) VALUES (1, 1, 1, 0, 'Ship the build on Friday.'), (1, 2, 1, 5, 'Agreed.');
INSERT INTO meeting_point (id, meetingId, kind, text, voiceId, line, auto, done, memberId, owner, mine) VALUES
  (1, 1, 'todo', 'Ship the build', 1, 1, 1, 0, 1, 'Ana', NULL),
  (2, 1, 'change', 'Shorter standup', NULL, NULL, 0, 0, NULL, '', 1);
`);
  old.close();

  const db = await import("@/lib/db");
  const store = await import("@/lib/meetings/store");
  db.setMode("live");
  const read = () => ({
    meeting: store.getMeeting(1),
    points: store.listPoints(1),
    lines: store.listLines(1),
    topics: store.listTopics(1),
  });
  const first = read();
  expect(first.meeting).toMatchObject({ summary: "We shipped.", summaryEdited: 0 });
  expect(first.points).toMatchObject([
    { id: 1, text: "Ship the build", auto: true, state: "suggested", due: null, flag: null, duplicateOf: null },
    { id: 2, text: "Shorter standup", auto: false, mine: true, state: "suggested", due: null, original: null },
  ]);
  expect(first.points.every((p) => p.original === null && p.noteId === null)).toBe(true);
  // A line nobody fixed has no original, so the key is left out.
  expect(first.lines).toEqual([
    { n: 1, voiceId: 1, at: 0, text: "Ship the build on Friday." },
    { n: 2, voiceId: 1, at: 5, text: "Agreed." },
  ]);
  expect(first.topics).toEqual([]);

  vi.resetModules();
  const again = await import("@/lib/db");
  const store2 = await import("@/lib/meetings/store");
  expect({
    meeting: store2.getMeeting(1),
    points: store2.listPoints(1),
    lines: store2.listLines(1),
    topics: store2.listTopics(1),
  }).toEqual(first);
  expect(again.getMode()).toBe("live");
  rmSync(momentDir, { recursive: true, force: true });
});
