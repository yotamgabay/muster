import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-db-"));
let db: typeof import("@/lib/db");
beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ana = {
  name: "Ana",
  role: "Web",
  groupName: "North",
  focus: 80,
  jiraAccountId: "j1",
  githubLogin: "Ana",
  active: true,
};

it("round trips a member and takes their presence and notes with them", () => {
  const id = db.saveMember(ana);
  expect(db.listMembers()).toEqual([{ id, ...ana }]);
  db.saveMember({ id, ...ana, active: false, githubLogin: "" });
  expect(db.listMembers()[0]).toMatchObject({ active: false, githubLogin: null });

  db.setPresence([{ memberId: id, day: "2026-01-05" }], "sick");
  db.setPresence([{ memberId: id, day: "2026-01-05" }], "remote");
  expect(db.loadSnapshot().presence).toEqual([{ memberId: id, day: "2026-01-05", status: "remote" }]);

  db.addNote(id, "2026-01-05", "Ask about leave");
  const [note] = db.listNotes(id);
  db.setNoteDone(note?.id ?? 0, true);
  expect(db.listNotes(id)[0]?.done).toBe(true);
  expect(db.listNotes(id + 1)).toEqual([]);

  db.deleteMember(id);
  expect([db.listNotes(), db.loadSnapshot().presence]).toEqual([[], []]);
});

it("rolls a failed write back as a whole", () => {
  const id = db.saveMember({ ...ana, jiraAccountId: "j2", githubLogin: "bo" });
  const cells = [
    { memberId: id, day: "2026-01-05" },
    { memberId: 999, day: "2026-01-05" },
  ];
  expect(() => db.setPresence(cells, "office")).toThrow();
  expect(db.loadSnapshot().presence).toEqual([]);
  expect(() => db.saveMember({ ...ana, jiraAccountId: "j3", githubLogin: "BO" })).toThrow(/UNIQUE/);
});

it("remembers how far back the last GitHub sync looked, so widening the setting does not change it", () => {
  db.saveGithub({ pulls: [], users: [], historyDays: 30 });
  db.saveSettings({ historyDays: 90 });
  expect(db.loadSnapshot().settings).toMatchObject({ historyDays: 90, githubSyncedDays: 30 });
});

it("keeps settings and secrets, readable by the owner only", () => {
  db.saveSettings({ workWeek: [0, 1], jiraBoardId: null });
  expect(db.getSettings()).toMatchObject({ workWeek: [0, 1], jiraBoardId: null, historyDays: 90 });
  db.setSecret("jiraToken", "abc12345");
  expect(db.getSecret("jiraToken")).toBe("abc12345");
  db.setSecret("jiraToken", null);
  expect(db.hasSecret("jiraToken")).toBe(false);
  if (process.platform !== "win32") expect(statSync(join(dir, "muster.db")).mode & 0o777).toBe(0o600);
});
