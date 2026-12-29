import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "troop-sample-time-"));
beforeAll(() => {
  process.env.MUSTER_DATA_DIR = dir;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("gives the sample retro a time, so its row in the library has one", async () => {
  const { db, setMode } = await import("@/lib/db");
  setMode("demo");
  const row = db("demo").prepare("SELECT time FROM meeting WHERE title = 'Sprint retro'").get();
  expect(row).toEqual({ time: "10:00" });
});
