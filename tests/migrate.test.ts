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
  store.deletePoint(7);
  store.addPoint(1, "todo", "Name a reviewer");
  const next = store.listPoints(1).find((p) => p.text === "Name a reviewer")!;
  expect(next.id).toBeGreaterThan(7);
  expect(store.setPointDone(7, true)).toBe(false);
  rmSync(pointsDir, { recursive: true, force: true });
});
