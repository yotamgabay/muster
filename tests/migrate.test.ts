import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, expect, it, vi } from "vitest";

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
});
