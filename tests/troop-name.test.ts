import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { REPO } from "@/lib/update";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const root = process.cwd();

/** Every file under this folder, as paths relative to the repository. */
function filesUnder(folder: string): string[] {
  return readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .map((name) => join(folder, name))
    .filter((path) => statSync(join(root, path)).isFile());
}

it("says Troop everywhere a user reads the name, and Muster nowhere", () => {
  const files = [...filesUnder("src"), ...filesUnder("release"), ...filesUnder(".github"), "README.md"];
  const left = files.filter((path) => readFileSync(join(root, path), "utf8").includes("Muster"));
  expect(left).toEqual([]);
});

it("titles the pages Troop and '<page> · Troop'", () => {
  expect(read("../src/app/layout.tsx")).toContain('title: { default: "Troop", template: "%s · Troop" },');
});

it("titles the release Troop version N and keeps the build tag", () => {
  expect(read("../.github/workflows/release.yml")).toContain(`--title "Troop version \${{ github.run_number }}"`);
});

it("opens a muster.db from before the rename with its rows, and creates no troop.db", async () => {
  const data = mkdtempSync(join(tmpdir(), "muster-data-"));
  writeFileSync(join(data, "mode"), "live");
  const old = new DatabaseSync(join(data, "muster.db"));
  old.exec(
    "CREATE TABLE member (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', focus INTEGER NOT NULL DEFAULT 100, jiraAccountId TEXT UNIQUE, githubLogin TEXT UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1);",
  );
  old.exec("INSERT INTO member (id, name) VALUES (1, 'Dana');");
  old.close();

  process.env.MUSTER_DATA_DIR = data;
  const { db } = await import("@/lib/db");
  expect(db().prepare("SELECT name FROM member").all()).toEqual([{ name: "Dana" }]);
  expect(existsSync(join(data, "troop.db"))).toBe(false);
  rmSync(data, { recursive: true, force: true });
});

it("keeps the repository and the launcher's data folder under their old names", () => {
  expect(REPO).toBe("yotamgabay/muster");
  expect(read("../release/launcher.mjs")).toContain('MUSTER_DATA_DIR: join(root, "data")');
});
