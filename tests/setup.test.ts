import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { folderOf, readState } from "../release/launcher.mjs";
import { copy, find, seed } from "../release/setup.mjs";

const setupScript = fileURLToPath(new URL("../release/setup.mjs", import.meta.url));

const scratch = mkdtempSync(join(tmpdir(), "muster-setup-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const dirs = (...parts: string[]) => {
  const dir = join(...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** An unpacked download: its muster folder with one version folder and the install files. */
function download(build: number, text = `server ${build}`): string {
  const muster = dirs(scratch, `download-${build}-${Math.random().toString(36).slice(2)}`, "muster");
  const version = dirs(muster, "versions", folderOf(build));
  writeFileSync(join(version, "server.js"), text);
  writeFileSync(join(version, "version.json"), JSON.stringify({ build }));
  for (const file of ["launcher.mjs", "setup.mjs", "start.sh", "start.cmd"])
    writeFileSync(join(muster, file), `${file} ${build}`);
  writeFileSync(join(muster, "current.json"), JSON.stringify({ version: build }));
  return muster;
}

/** A data folder the way Troop keeps it: database, WAL, secrets, a recording and a model. */
function dataFolder(parent: string, tag: string): string {
  const data = dirs(parent, "data");
  writeFileSync(join(data, "muster.db"), Buffer.from([0, 1, 2, 250, 251]));
  writeFileSync(join(data, "muster.db-wal"), `wal ${tag}`);
  writeFileSync(join(data, "secrets.json"), `{"key":"${tag}"}`, { mode: 0o600 });
  dirs(data, "recordings", "שבוע 1");
  writeFileSync(join(data, "recordings", "שבוע 1", "a b.wav"), tag);
  dirs(data, "models");
  writeFileSync(join(data, "models", "model.bin"), tag);
  return data;
}

function listing(folder: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const here = rel ? `${rel}/${name}` : name;
      if (statSync(path).isDirectory()) walk(path, here);
      else out.push(`${here}=${readFileSync(path, "utf8")}`);
    }
  };
  walk(folder, "");
  return out.sort();
}

describe("setup: seed", () => {
  it("makes an empty folder runnable, and a second run changes nothing", () => {
    const pkg = download(3);
    const root = join(scratch, "install", "Troop muster");
    expect(seed(pkg, root)).toBe("installed");
    expect(readState(root)).toEqual({ version: 3 });
    expect(existsSync(join(root, "versions", folderOf(3), "server.js"))).toBe(true);
    for (const file of ["launcher.mjs", "setup.mjs", "start.sh", "start.cmd"])
      expect(existsSync(join(root, file))).toBe(true);

    const before = listing(root);
    expect(seed(pkg, root)).toBe("unchanged");
    expect(listing(root)).toEqual(before);
  });

  it("takes a newer download as pending with the old version as previous, and never touches data", () => {
    const root = join(scratch, "upgrade");
    seed(download(3), root);
    const data = dataFolder(root, "keep");
    const bytes = listing(data);

    expect(seed(download(4), root)).toBe("pending");
    expect(readState(root)).toEqual({ version: 4, previous: 3, pending: true });
    expect(existsSync(join(root, "versions", folderOf(3)))).toBe(true);
    expect(listing(data)).toEqual(bytes);
  });

  it("changes nothing for an older, equal, pending or failed download", () => {
    const root = join(scratch, "no-change");
    seed(download(5), root);
    expect(seed(download(4), root)).toBe("unchanged");
    expect(seed(download(5), root)).toBe("unchanged");
    expect(readState(root)).toEqual({ version: 5 });

    writeFileSync(join(root, "current.json"), JSON.stringify({ version: 5, failed: 6 }));
    expect(seed(download(6), root)).toBe("unchanged");
    expect(readState(root)).toEqual({ version: 5, failed: 6 });

    writeFileSync(join(root, "current.json"), JSON.stringify({ version: 5, previous: 4, pending: true }));
    expect(seed(download(7), root)).toBe("unchanged");
    expect(readState(root)).toEqual({ version: 5, previous: 4, pending: true });
  });
});

describe("setup: find", () => {
  it("returns [] for a home folder with no old install", () => {
    expect(find(dirs(scratch, "empty home"))).toEqual([]);
  });

  it("finds X/data and X/muster/data one level below the usual folders, newest first", () => {
    const home = dirs(scratch, "home with spaces", "בית");
    const old = dataFolder(dirs(home, "Desktop", "muster"), "old");
    const newer = dataFolder(dirs(home, "Documents", "checkout", "muster"), "new");
    // Two levels below Downloads is too deep to be offered.
    dataFolder(dirs(home, "Downloads", "a", "b"), "skip");
    const past = new Date(Date.now() - 86_400_000);
    utimesSync(join(old, "muster.db"), past, past);

    expect(find(home)).toEqual([newer, old]);
  });
});

describe("setup: copy", () => {
  it("copies the database, WAL, secrets, recordings and models byte for byte and leaves the source as it was", () => {
    const source = join(scratch, "old checkout", "muster");
    const data = dataFolder(source, "copy");
    const before = listing(data);
    const root = join(scratch, "copy-target", "נתונים");
    seed(download(8), root);

    const result = copy(source, root);
    expect(result.to).toBe(join(root, "data"));
    expect(result.kept).toBeNull();
    expect(listing(join(root, "data"))).toEqual(before);
    expect(statSync(join(root, "data", "secrets.json")).mode & 0o777).toBe(0o600);
    expect(listing(data)).toEqual(before);
  });

  it("accepts the data folder itself and keeps existing data as data.before-copy", () => {
    const root = join(scratch, "keep-old");
    seed(download(9), root);
    dataFolder(root, "current");
    const incoming = dataFolder(join(scratch, "incoming"), "incoming");

    const result = copy(incoming, root);
    expect(readFileSync(join(root, "data", "muster.db-wal"), "utf8")).toBe("wal incoming");
    expect(readFileSync(join(result.kept as string, "muster.db-wal"), "utf8")).toBe("wal current");
    expect(result.kept).toBe(join(root, "data.before-copy"));
  });

  it("never removes an earlier data.before-copy", () => {
    const root = join(scratch, "keep-twice");
    seed(download(9), root);
    dataFolder(root, "one");
    copy(dataFolder(join(scratch, "a"), "two"), root);
    dataFolder(root, "three");
    const result = copy(dataFolder(join(scratch, "b"), "four"), root);
    expect(result.kept).toBe(join(root, "data.before-copy-2"));
    expect(readFileSync(join(root, "data.before-copy", "muster.db-wal"), "utf8")).toBe("wal one");
    expect(readFileSync(join(root, "data.before-copy-2", "muster.db-wal"), "utf8")).toBe("wal three");
  });

  it("refuses a folder without data and leaves root/data intact", () => {
    const root = join(scratch, "refuse");
    seed(download(9), root);
    const data = dataFolder(root, "intact");
    const bytes = listing(data);
    expect(() => copy(dirs(scratch, "no data here"), root)).toThrow("no Troop data");
    expect(listing(data)).toEqual(bytes);
  });

  it("refuses a source inside the Troop folder", () => {
    const root = join(scratch, "inside");
    seed(download(9), root);
    const data = dataFolder(root, "inside");
    const bytes = listing(data);
    expect(() => copy(root, root)).toThrow("outside Troop");
    expect(listing(data)).toEqual(bytes);
    expect(existsSync(join(root, "data.tmp"))).toBe(false);
  });

  it("replaces a leftover data.tmp from an earlier interrupted copy", () => {
    const root = join(scratch, "leftover");
    seed(download(9), root);
    mkdirSync(join(root, "data.tmp"));
    writeFileSync(join(root, "data.tmp", "junk"), "old");
    copy(dataFolder(join(scratch, "leftover-source"), "clean"), root);
    expect(existsSync(join(root, "data.tmp"))).toBe(false);
    expect(existsSync(join(root, "data", "junk"))).toBe(false);
    expect(readFileSync(join(root, "data", "muster.db-wal"), "utf8")).toBe("wal clean");
  });

  it.skipIf(process.platform === "win32")("copies a linked subfolder as a real folder with the same bytes", () => {
    const source = join(scratch, "linked-source");
    const data = dataFolder(source, "linked");
    const shared = dirs(scratch, "shared models");
    writeFileSync(join(shared, "model.bin"), "linked");
    rmSync(join(data, "models"), { recursive: true, force: true });
    symlinkSync(shared, join(data, "models"), "dir");
    const before = listing(data);

    const root = join(scratch, "linked-target");
    seed(download(10), root);
    copy(source, root);
    expect(lstatSync(join(root, "data", "models")).isSymbolicLink()).toBe(false);
    expect(lstatSync(join(root, "data", "models")).isDirectory()).toBe(true);
    expect(listing(join(root, "data"))).toEqual(before);
  });

  it.skipIf(process.platform === "win32")(
    "keeps root/data intact when the copy fails midway, and leaves no data.tmp",
    async () => {
      const root = join(scratch, "midcopy");
      seed(download(9), root);
      const live = dataFolder(root, "live");
      const bytes = listing(live);

      // A socket in the source cannot be copied, so cpSync throws after the copy has started.
      const source = dataFolder(join(scratch, "midcopy-source"), "socket");
      const sock = join(source, "s.sock");
      const server = createServer();
      await new Promise<void>((done) => server.listen(sock, done));
      try {
        expect(() => copy(source, root)).toThrow();
      } finally {
        await new Promise<void>((done) => server.close(() => done()));
      }
      expect(listing(join(root, "data"))).toEqual(bytes);
      expect(existsSync(join(root, "data.tmp"))).toBe(false);
    },
  );
});

describe("setup: command line", () => {
  it("prints nothing when no old install is found", () => {
    const home = dirs(scratch, "cli empty home");
    expect(execFileSync(process.execPath, [setupScript, "find", home], { encoding: "utf8" })).toBe("");
  });

  it("prints exactly the path of one old install", () => {
    const home = dirs(scratch, "cli one home");
    const data = dataFolder(dirs(home, "Desktop", "muster"), "cli");
    expect(execFileSync(process.execPath, [setupScript, "find", home], { encoding: "utf8" })).toBe(`${data}\n`);
  });
});
