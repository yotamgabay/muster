/**
 * Installs ready-built releases of Troop from GitHub, beside the running version. Nothing downloaded is run here:
 * the archive is checked against its SHA-256, unpacked, and only then does the launcher start it (release/launcher.mjs).
 * Data lives in muster/data and is never touched.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const REPO = "yotamgabay/muster";
export const SOURCE = { api: "https://api.github.com", downloads: `https://github.com/${REPO}/releases/download` };
export interface Source {
  api: string;
  downloads: string;
}
export type Platform = "linux" | "win";

/** What current.json says. Versions are named by build number. */
export interface State {
  version: number;
  previous?: number;
  pending?: boolean;
  failed?: number;
}
export interface Installed {
  root: string;
  build: number;
}

/** A message that can be shown to the lead as it is. */
export class UpdateError extends Error {}

export const folderOf = (build: number) => String(build).padStart(6, "0");

/** The running version, when its launcher started it. Null in development and when run from source. */
export function installed(): Installed | null {
  const root = process.env.MUSTER_ROOT;
  if (!root) return null;
  try {
    const info = JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ process.cwd(), "version.json"), "utf8")) as {
      build?: unknown;
    };
    if (typeof info.build === "number" && Number.isSafeInteger(info.build) && info.build > 0)
      return { root, build: info.build };
  } catch {
    // Not a version folder.
  }
  return null;
}

/** The release archives are built for Windows and Linux only. */
export function systemOf(): Platform | null {
  if (process.platform === "win32") return "win";
  return process.platform === "linux" ? "linux" : null;
}

export function readState(root: string): State {
  return JSON.parse(readFileSync(join(root, "current.json"), "utf8")) as State;
}
export function writeState(root: string, state: State) {
  const file = join(root, "current.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}
/** The build that the launcher gave up on, or null. */
export function failedBuild(root: string): number | null {
  try {
    return readState(root).failed ?? null;
  } catch {
    return null;
  }
}

/** The files beside versions/ that the launcher starts Troop with. Each version carries its own copies in install/. */
const LAUNCHER_FILES = ["launcher.mjs", "start.cmd", "start.sh"];

/**
 * Brings the launcher files in the install folder up to the running version's. Runs only once the launcher has
 * accepted this version: nothing is written while it is pending or when it is another build. Each file is written
 * beside the old one and renamed over it, because a start script may be open. Missing source files are skipped.
 */
export function refreshLauncher(
  root: string,
  build: number,
  from = join(/*turbopackIgnore: true*/ process.cwd(), "install"),
): boolean {
  const state = readState(root);
  if (state.pending || state.version !== build) return false;
  for (const name of LAUNCHER_FILES) {
    const source = join(/*turbopackIgnore: true*/ from, name);
    if (!existsSync(/*turbopackIgnore: true*/ source)) continue;
    const bytes = readFileSync(/*turbopackIgnore: true*/ source);
    const target = join(/*turbopackIgnore: true*/ root, name);
    if (existsSync(/*turbopackIgnore: true*/ target) && readFileSync(/*turbopackIgnore: true*/ target).equals(bytes))
      continue;
    writeFileSync(`${target}.tmp`, bytes);
    if (name === "start.sh") chmodSync(`${target}.tmp`, 0o755);
    renameSync(`${target}.tmp`, target);
  }
  return true;
}

const headers = { "user-agent": "muster", accept: "application/vnd.github+json" };

/** The build number of the newest release, or null when that release is not a Troop build. */
export async function latestBuild(source: Source = SOURCE): Promise<number | null> {
  const res = await fetch(`${source.api}/repos/${REPO}/releases/latest`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new UpdateError(`GitHub answered ${res.status}.`);
  const { tag_name: tag } = (await res.json()) as { tag_name?: unknown };
  const match = typeof tag === "string" ? /^build-(\d{1,6})$/.exec(tag) : null;
  return match ? Number(match[1]) : null;
}

async function text(url: string): Promise<string> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new UpdateError(`The release answered ${res.status}.`);
  return res.text();
}

/** Streams the archive to disk and returns its SHA-256 as it goes. */
async function download(url: string, file: string): Promise<string> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20 * 60_000) });
  if (!res.ok || !res.body) throw new UpdateError(`The download answered ${res.status}.`);
  const hash = createHash("sha256");
  await pipeline(
    Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
    new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    }),
    createWriteStream(file),
  );
  return hash.digest("hex");
}

function untar(cwd: string, name: string): Promise<void> {
  const tar =
    process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  return new Promise((done, fail) => {
    const child = spawn(tar, ["-xzf", name], { cwd, stdio: "ignore" });
    child.once("error", () => fail(new UpdateError("The download could not be unpacked.")));
    child.once("exit", (code) => (code === 0 ? done() : fail(new UpdateError("The download could not be unpacked."))));
  });
}

/**
 * Downloads build `build`, checks it, and unpacks it beside the current version. current.json then names it as
 * pending, with the current version as previous. Writes nothing outside `tmp`, `versions` and current.json.
 */
export async function install(
  root: string,
  current: State,
  build: number,
  source: Source,
  platform: Platform,
): Promise<void> {
  if (!Number.isSafeInteger(build) || build < 1 || build > 999999) throw new UpdateError("That is not a Troop build.");
  if (build === current.version || build === current.previous) throw new UpdateError("That version is in use.");
  const name = `muster-${platform}-x64.tar.gz`;
  const url = `${source.downloads}/build-${build}/${name}`;
  const tmp = join(root, "tmp");
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  try {
    const expected = (await text(`${url}.sha256`)).trim().split(/\s+/)[0] ?? "";
    if (!/^[0-9a-f]{64}$/.test(expected)) throw new UpdateError("The release has no usable checksum.");
    const actual = await download(url, join(tmp, name));
    if (actual !== expected) throw new UpdateError("The download does not match its checksum. Try again later.");
    await untar(tmp, name);

    const from = join(tmp, "muster", "versions", folderOf(build));
    const info: { build?: unknown } = existsSync(join(from, "version.json"))
      ? (JSON.parse(readFileSync(join(from, "version.json"), "utf8")) as { build?: unknown })
      : {};
    if (info.build !== build) throw new UpdateError("The download is not the Troop build it says it is.");

    const to = join(root, "versions", folderOf(build));
    rmSync(to, { recursive: true, force: true }); // left over from an earlier try; the running ones are never this
    mkdirSync(join(root, "versions"), { recursive: true });
    renameSync(from, to);
    writeState(root, { version: build, previous: current.version, pending: true });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
