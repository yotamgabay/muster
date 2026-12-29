/**
 * Sets up the Troop folder that the single download runs from, finds old folder installs, and copies their data over.
 * Plain JavaScript without dependencies, like launcher.mjs, which it reuses. Copied to muster/setup.mjs by release/pack.mjs.
 *
 *   node setup.mjs seed <unpacked muster folder> <root>
 *   node setup.mjs find <home folder>
 *   node setup.mjs copy <chosen folder> <root>
 *
 * The source of every copy is only read. Data is never part of a version, so seed never touches root/data.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { folderOf, readState, writeState } from "./launcher.mjs";

/** Files of the install folder around the versions; a new version brings its own copies. */
const INSTALL_FILES = ["launcher.mjs", "setup.mjs", "start.sh", "start.cmd"];
/** A folder holds Troop data when one of these is in it. */
const DATA_MARKERS = ["muster.db", "demo.db", "mode"];

/** The build an unpacked muster folder carries, from its current.json. */
function buildOf(unpacked) {
  const build = readState(unpacked).version;
  if (!Number.isInteger(build)) throw new Error("The download does not name its build.");
  if (!existsSync(join(unpacked, "versions", folderOf(build))))
    throw new Error(`The download has no version ${build} folder.`);
  return build;
}

function copyInstallFiles(unpacked, root) {
  for (const file of INSTALL_FILES) cpSync(join(unpacked, file), join(root, file), { force: true });
}

/**
 * Makes `root` runnable from the download. A new folder gets the whole download and its current version. An existing
 * folder takes a newer download as a pending version, which the launcher tries and rolls back if it fails. Otherwise
 * nothing changes.
 */
export function seed(unpacked, root) {
  const build = buildOf(unpacked);
  mkdirSync(root, { recursive: true });
  if (!existsSync(join(root, "current.json"))) {
    cpSync(join(unpacked, "versions"), join(root, "versions"), { recursive: true });
    copyInstallFiles(unpacked, root);
    // Last, so that a folder cut short while copying is not taken for a finished install.
    writeState(root, { version: build });
    return "installed";
  }
  const state = readState(root);
  if (state.pending || state.failed === build || build <= state.version) return "unchanged";
  cpSync(join(unpacked, "versions", folderOf(build)), join(root, "versions", folderOf(build)), {
    recursive: true,
    force: true,
  });
  copyInstallFiles(unpacked, root);
  writeState(root, { version: build, previous: state.version, pending: true });
  return "pending";
}

/** True when `path` holds Troop data itself. */
function hasData(path) {
  return DATA_MARKERS.some((name) => existsSync(join(path, name)));
}

/** The data folder inside a folder that may be a source checkout, a muster folder or a data folder. */
function dataSourceOf(chosen) {
  if (hasData(join(chosen, "data"))) return join(chosen, "data");
  if (hasData(chosen)) return chosen;
  return null;
}

/** Folders where an old install may be, and one level below each. */
function candidateFolders(home) {
  const bases = ["", "Desktop", "Documents", "Downloads"].map((name) => join(home, name));
  const folders = [];
  for (const base of bases) {
    folders.push(base);
    for (const name of safeList(base)) {
      const sub = join(base, name);
      if (isDirectory(sub)) folders.push(sub);
    }
  }
  return [...new Set(folders)];
}

function safeList(folder) {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Finds the data folders of old installs: `X/data` or `X/muster/data` holding muster.db, for X in the home folder,
 * Desktop, Documents and Downloads and one level below each. Newest muster.db first. Unreadable folders are skipped.
 */
export function find(home) {
  const found = new Map();
  for (const folder of candidateFolders(home)) {
    for (const data of [join(folder, "data"), join(folder, "muster", "data")]) {
      const db = join(data, "muster.db");
      if (!existsSync(db)) continue;
      try {
        found.set(data, statSync(db).mtimeMs);
      } catch {
        // Unreadable: skipped.
      }
    }
  }
  return [...found.entries()].sort((a, b) => b[1] - a[1]).map(([path]) => path);
}

function isInside(path, folder) {
  const rel = relative(folder, path);
  return rel === "" || (!isAbsolute(rel) && rel.split(/[\\/]/)[0] !== "..");
}

/** The first name in `root` that is not taken: data.before-copy, then data.before-copy-2, and so on. */
function freeKeepName(root) {
  let name = join(root, "data.before-copy");
  for (let n = 2; existsSync(name); n++) name = join(root, `data.before-copy-${n}`);
  return name;
}

/**
 * Copies a folder tree into an existing folder. Links are followed, so a linked subfolder becomes a real folder with
 * the same bytes. Anything that is not a file or a folder (a socket, a pipe) throws, rather than being left out silently.
 */
function copyTree(from, to) {
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    const dst = join(to, name);
    const info = statSync(src); // follows links
    if (info.isDirectory()) {
      mkdirSync(dst);
      copyTree(src, dst);
    } else if (info.isFile()) {
      copyFileSync(src, dst);
    } else {
      throw new Error(`Cannot copy ${src}: it is not a file or a folder.`);
    }
  }
}

/**
 * Copies the data of an old install into root/data. The copy is made beside it first and only then swapped in, so a
 * failed copy leaves root/data as it was. An existing root/data is kept as data.before-copy, never removed. The
 * source is only read.
 */
export function copy(chosen, root) {
  const from = resolve(chosen);
  const to = resolve(root);
  const source = dataSourceOf(from);
  if (!source) throw new Error("This folder has no Troop data.");
  if (isInside(from, to) || isInside(source, to)) throw new Error("Choose a folder outside Troop's own folder.");

  const tmp = join(to, "data.tmp");
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  try {
    mkdirSync(tmp, { mode: 0o700 });
    copyTree(source, tmp);
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }

  const live = join(to, "data");
  let kept = null;
  if (existsSync(live)) {
    kept = freeKeepName(to);
    renameSync(live, kept);
  }
  try {
    renameSync(tmp, live);
  } catch (error) {
    if (kept) renameSync(kept, live);
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
  return { from: source, to: live, kept };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, first, second] = process.argv.slice(2);
  try {
    if (command === "seed") console.log(seed(resolve(first), resolve(second)));
    else if (command === "find")
      for (const path of find(resolve(first))) console.log(path); // one path a line, for main.rs
    else if (command === "copy") console.log(JSON.stringify(copy(first, second)));
    else throw new Error("Use: setup.mjs seed|find|copy ...");
  } catch (error) {
    console.error(`Troop setup failed: ${error.message}`);
    process.exit(1);
  }
}
