import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { PullActivity } from "@/lib/types";

const dir = mkdtempSync(join(tmpdir(), "muster-seed-"));
beforeAll(() => {
  process.env.MUSTER_DATA_DIR = dir;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Activity as a sync from before the files and check counts were kept stored it. */
const older = (a: PullActivity): PullActivity => {
  const { files: _files, ...rest } = a;
  return { ...rest, commits: rest.commits.map(({ runs: _runs, ...c }) => c) };
};

it("seeds sample review activity again when the stored activity has no files", async () => {
  vi.resetModules();
  const first = await import("@/lib/db");
  const d = first.db("demo");
  const rows = d.prepare("SELECT pullId, data FROM pull_activity").all() as { pullId: string; data: string }[];
  expect(rows.length).toBeGreaterThan(0);
  const write = d.prepare("UPDATE pull_activity SET data=? WHERE pullId=?");
  for (const r of rows) write.run(JSON.stringify(older(JSON.parse(r.data) as PullActivity)), r.pullId);
  expect(d.prepare(`SELECT 1 FROM pull_activity WHERE data LIKE '%"files":%' LIMIT 1`).get()).toBeUndefined();
  d.close();

  // Reopening the file in a fresh module, as a new run of the app does.
  vi.resetModules();
  const again = await import("@/lib/db");
  again.db("demo");
  const after = again
    .allIn<{ data: string }>("demo", "SELECT data FROM pull_activity")
    .map((r) => JSON.parse(r.data) as PullActivity);
  expect(after).toHaveLength(rows.length);
  for (const a of after) expect(Array.isArray(a.files)).toBe(true);
  expect(after.some((a) => a.commits.some((c) => c.runs !== undefined))).toBe(true);
});
