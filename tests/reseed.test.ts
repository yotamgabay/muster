import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-reseed-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("reseeds the sample team with ids never used before, so a page left open cannot name a new person", async () => {
  process.env.MUSTER_DATA_DIR = dir;
  let db = await import("@/lib/db");
  const gone: number[] = [];
  for (let round = 0; round < 2; round++) {
    const before = db.listMembers().map((m) => m.id);
    expect(before).toHaveLength(6);
    for (const id of before) db.deleteMember(id);
    gone.push(...before);

    // A restart: the open database is cached per process, so load the modules again.
    vi.resetModules();
    db = await import("@/lib/db");
    const ids = db.listMembers().map((m) => m.id);
    expect(ids).toHaveLength(6);
    for (const id of ids) expect(id).toBeGreaterThan(Math.max(...gone));
    expect(new Set(db.loadSnapshot().presence.map((p) => p.memberId))).toEqual(new Set(ids));
  }
});
