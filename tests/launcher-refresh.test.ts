import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "@/instrumentation";
import { readState, refreshLauncher, type State, writeState } from "@/lib/update";

const NAMES = ["launcher.mjs", "start.cmd", "start.sh"];
const scratch = mkdtempSync(join(tmpdir(), "muster-refresh-"));
const folder = () => mkdtempSync(join(scratch, "dir-"));

/** An installed copy as the launcher leaves it: the old files say Muster, current.json names the state. */
function rootAt(state: State): string {
  const root = folder();
  writeState(root, state);
  for (const name of NAMES) writeFileSync(join(root, name), `Muster ${name}\n`);
  mkdirSync(join(root, "versions", "000037"), { recursive: true });
  writeFileSync(join(root, "versions", "000037", "version.json"), JSON.stringify({ build: 37 }));
  mkdirSync(join(root, "data"));
  writeFileSync(join(root, "data", "muster.db"), Buffer.from([1, 2, 3, 250]));
  return root;
}
/** The install folder of a release: the new launcher files, as release/pack.mjs puts them. */
function newInstall(): string {
  const from = folder();
  for (const name of NAMES) writeFileSync(join(from, name), `Troop ${name}\n`);
  return from;
}
const read = (root: string, name: string) => readFileSync(join(root, name), "utf8");

beforeAll(async () => {
  // Load the module before any test fakes the timers or the working folder.
  await import("@/lib/update");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("refreshLauncher", () => {
  it("copies the three launcher files from the running version when it is accepted", () => {
    const root = rootAt({ version: 38, previous: 37 });
    const from = newInstall();
    expect(refreshLauncher(root, 38, from)).toBe(true);
    for (const name of NAMES) expect(read(root, name)).toBe(read(from, name));
    expect(readState(root)).toEqual({ version: 38, previous: 37 });
  });

  it("writes nothing while the version is pending or when it is another build", () => {
    for (const [state, build] of [
      [{ version: 38, previous: 37, pending: true }, 38],
      [{ version: 38, previous: 37 }, 37],
    ] as const) {
      const root = rootAt(state);
      const from = newInstall();
      expect(refreshLauncher(root, build, from)).toBe(false);
      for (const name of NAMES) expect(read(root, name)).toBe(`Muster ${name}\n`);
    }
  });

  it("leaves current.json, data and the versions alone, so rollback keeps its previous version", () => {
    const root = rootAt({ version: 38, previous: 37 });
    const before = {
      state: readFileSync(join(root, "current.json"), "utf8"),
      db: readFileSync(join(root, "data", "muster.db")),
      previous: readFileSync(join(root, "versions", "000037", "version.json"), "utf8"),
      versions: readdirSync(join(root, "versions")).sort(),
    };
    refreshLauncher(root, 38, newInstall());
    expect(readFileSync(join(root, "current.json"), "utf8")).toBe(before.state);
    expect(readFileSync(join(root, "data", "muster.db"))).toEqual(before.db);
    expect(readFileSync(join(root, "versions", "000037", "version.json"), "utf8")).toBe(before.previous);
    expect(readdirSync(join(root, "versions")).sort()).toEqual(before.versions);
  });

  it("does not throw without an install folder, and leaves a missing file alone", () => {
    const root = rootAt({ version: 38, previous: 37 });
    expect(() => refreshLauncher(root, 38, join(scratch, "no-such-folder"))).not.toThrow();
    for (const name of NAMES) expect(read(root, name)).toBe(`Muster ${name}\n`);

    const partial = newInstall();
    rmSync(join(partial, "launcher.mjs"));
    refreshLauncher(root, 38, partial);
    expect(read(root, "launcher.mjs")).toBe("Muster launcher.mjs\n");
    expect(read(root, "start.sh")).toBe(read(partial, "start.sh"));
  });

  it("leaves no temporary file behind and keeps start.sh executable", () => {
    const root = rootAt({ version: 38, previous: 37 });
    refreshLauncher(root, 38, newInstall());
    expect(readdirSync(root).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    if (process.platform !== "win32") expect(statSync(join(root, "start.sh")).mode & 0o777).toBe(0o755);
  });
});

describe("register", () => {
  const before = { root: process.env.MUSTER_ROOT, runtime: process.env.NEXT_RUNTIME };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    for (const [key, value] of [
      ["MUSTER_ROOT", before.root],
      ["NEXT_RUNTIME", before.runtime],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  /** A running version folder inside an installed copy, as the launcher starts it. */
  function runningVersion(state: State) {
    const root = rootAt(state);
    const dir = join(root, "versions", "000038");
    mkdirSync(join(dir, "install"), { recursive: true });
    writeFileSync(join(dir, "version.json"), JSON.stringify({ build: 38 }));
    const install = join(dir, "install");
    for (const name of NAMES) writeFileSync(join(install, name), `Troop ${name}\n`);
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    return root;
  }

  it("does nothing when the copy is not installed", async () => {
    delete process.env.MUSTER_ROOT;
    process.env.NEXT_RUNTIME = "nodejs";
    vi.spyOn(process, "cwd").mockReturnValue(join(scratch, "nowhere"));
    await register();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does nothing outside the Node.js server runtime", async () => {
    const root = runningVersion({ version: 38, previous: 37 });
    process.env.MUSTER_ROOT = root;
    process.env.NEXT_RUNTIME = "edge";
    await register();
    expect(vi.getTimerCount()).toBe(0);
    expect(read(root, "start.sh")).toBe("Muster start.sh\n");
  });

  it("waits while pending, then copies on the timer once the launcher has accepted the version", async () => {
    const root = runningVersion({ version: 38, previous: 37, pending: true });
    process.env.MUSTER_ROOT = root;
    process.env.NEXT_RUNTIME = "nodejs";
    await register();
    expect(read(root, "start.sh")).toBe("Muster start.sh\n");
    expect(vi.getTimerCount()).toBe(1);

    writeState(root, { version: 38, previous: 37 });
    vi.advanceTimersByTime(5000);
    for (const name of NAMES) expect(read(root, name)).toBe(`Troop ${name}\n`);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("release/pack.mjs", () => {
  it("puts the three launcher files in the version folder's install/", () => {
    const pack = readFileSync(new URL("../release/pack.mjs", import.meta.url), "utf8");
    expect(pack).toContain('"install"');
    expect(pack).toMatch(/"launcher\.mjs", "start\.sh", "start\.cmd"/);
    expect(pack).toMatch(/join\(dir, "install", file\)/);
    expect(pack).toMatch(/join\(dir, "install", "start\.sh"\), 0o755/);
  });
});
