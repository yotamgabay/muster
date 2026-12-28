/**
 * Installs ready-built releases of Troop from GitHub, beside the running version. Nothing downloaded is run here:
 * the archive is checked against its SHA-256, unpacked, and only then does the launcher start it (release/launcher.mjs).
 * Data lives in muster/data and is never touched.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Readable, Transform, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const REPO = "yotamgabay/muster";
export const SOURCE: Source = {
  api: "https://api.github.com",
  downloads: `https://github.com/${REPO}/releases/download`,
  latest: `https://github.com/${REPO}/releases/latest`,
};
export interface Source {
  api: string;
  downloads: string;
  /** The release page, which redirects to the newest tag. Read when the API is rate limited. */
  latest?: string;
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

export type Step = "check" | "download" | "verify" | "unpack" | "restart";
export type Progress = { step: Step; received?: number; total?: number };
export type Failure = { step: Step; reason: string; advice: string; details: string };
export type UpdateStatus = {
  running: boolean;
  build?: number;
  progress?: Progress;
  failure?: Failure;
  message?: string;
};

/** What went wrong, for explain(). Never shown as it is. `reset` is the time in milliseconds when the limit ends. */
export interface UpdateInfo {
  kind?: string;
  status?: number;
  code?: string;
  reset?: number;
  transient?: boolean;
}

/** A message that can be shown to the lead as it is. */
export class UpdateError extends Error {
  info?: UpdateInfo;
  constructor(message: string, info?: UpdateInfo) {
    super(message);
    this.info = info;
  }
}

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

/**
 * Why the launcher gave up on `build`, as one sentence, from update-failed.json. Undefined when the log is missing,
 * unreadable or about another build. Versions from before the log existed have no reason.
 */
export function failedReason(root: string, build: number): string | undefined {
  try {
    const log = JSON.parse(readFileSync(join(root, "update-failed.json"), "utf8")) as {
      build?: unknown;
      why?: unknown;
      code?: unknown;
    };
    if (log.build !== build) return undefined;
    if (log.why === "exited") {
      const code = typeof log.code === "number" ? ` (code ${log.code})` : "";
      return `It stopped right away${code}.`;
    }
    if (log.why === "timeout") return "It did not answer in time.";
  } catch {
    // No log, or not a log this version knows.
  }
  return undefined;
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
const DEFAULT_WAITS = [1000, 3000, 8000];
const RENAME_WAITS = [500, 1000, 2000, 4000];
const STALL_MS = 60_000;
const LOCKED = ["EPERM", "EACCES", "EBUSY"];
const RETRY_STATUS = [408, 429, 500, 502, 503, 504];
const CONNECT =
  /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_[A-Z_]+)$/;
const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)/;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The error and the errors under it: its cause, and the errors of an AggregateError. */
function chainOf(e: unknown, depth = 0): unknown[] {
  if (depth > 4 || typeof e !== "object" || e === null) return [];
  const { cause, errors } = e as { cause?: unknown; errors?: unknown };
  return [
    e,
    ...chainOf(cause, depth + 1),
    ...(Array.isArray(errors) ? errors.flatMap((x: unknown) => chainOf(x, depth + 1)) : []),
  ];
}
function infoOf(e: unknown): UpdateInfo {
  for (const x of chainOf(e)) if (x instanceof UpdateError && x.info) return x.info;
  return {};
}
function codeOf(e: unknown): string | undefined {
  const own = infoOf(e).code;
  if (own) return own;
  const found = chainOf(e)
    .map((x) => (x as { code?: unknown }).code)
    .find((c): c is string => typeof c === "string");
  return found;
}
function isTimeout(e: unknown): boolean {
  return chainOf(e).some((x) => {
    const name = (x as { name?: unknown }).name;
    return name === "TimeoutError" || name === "AbortError";
  });
}
/** The status a fetch answered with, when the error carries one or its message names a proxy status. */
function statusOf(e: unknown): number | undefined {
  const own = infoOf(e).status;
  if (own !== undefined) return own;
  for (const x of chainOf(e)) {
    const m = x instanceof Error ? /Proxy response \((\d{3})\)/.exec(x.message) : null;
    if (m?.[1]) return Number(m[1]);
  }
  return undefined;
}

/** Whether another try can help. Rate limits, certificates, 404, 407 and a full disk never can. */
function transient(e: unknown): boolean {
  const info = infoOf(e);
  if (info.kind === "rate") return false;
  const code = codeOf(e);
  if (code === "ENOSPC" || (code !== undefined && CERTIFICATE.test(code))) return false;
  const status = statusOf(e);
  if (status === 404 || status === 407) return false;
  if (status !== undefined && RETRY_STATUS.includes(status)) return true;
  if (info.transient) return true;
  if (code !== undefined && CONNECT.test(code)) return true;
  return isTimeout(e);
}

/** Runs `fn`, and again after each wait while the failure is transient. One try per wait, plus the first. */
export async function retry<T>(fn: () => Promise<T>, waits: number[] = DEFAULT_WAITS): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const wait = waits[i];
      if (wait === undefined || !transient(e)) throw e;
      await sleep(wait);
    }
  }
}

const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * Turns any error from an install step into a short reason and advice for the lead. The details hold only what is
 * safe to copy: the step, the builds, the platform, the HTTP status, an error code and the time. Never a message,
 * URL, path or header.
 */
export function explain(e: unknown, step: Step, build?: number): Failure {
  const info = infoOf(e);
  const code = codeOf(e);
  const status = statusOf(e);
  const messages = chainOf(e)
    .map((x) => (x instanceof Error ? x.message : ""))
    .join(" ");
  let reason: string;
  let advice: string;
  if (info.kind === "rate") {
    const at = info.reset === undefined ? undefined : clock(info.reset);
    reason = at ? `GitHub is limiting requests until ${at}.` : "GitHub is limiting requests for now.";
    advice = at ? "" : "Wait a while.";
  } else if (status === 407 || /Proxy response \(\d{3}\)/.test(messages)) {
    reason = `A proxy refused the connection (${status}).`;
    advice = "Ask IT, or check the HTTPS_PROXY setting.";
  } else if ((code !== undefined && CERTIFICATE.test(code)) || CERTIFICATE.test(messages)) {
    reason = "A security certificate could not be checked.";
    advice = "A company certificate must be in the system's certificate store. Ask IT.";
  } else if (info.kind === "cut") {
    reason = "The download was cut short.";
    advice = "";
  } else if (code !== undefined && CONNECT.test(code)) {
    reason = "Could not reach GitHub.";
    advice = "Check the internet, VPN or proxy connection.";
  } else if (isTimeout(e) || info.kind === "timeout") {
    reason = step === "download" ? "The download stopped responding." : "GitHub did not answer in time.";
    advice = "Check the connection.";
  } else if (code === "ENOSPC") {
    reason = "The disk is full.";
    advice = "Free some disk space.";
  } else if (code !== undefined && LOCKED.includes(code) && process.platform === "win32") {
    reason = "A file in the Troop folder is locked, often by antivirus.";
    advice = "Allow the Troop folder in your antivirus, or wait a moment.";
  } else if (code !== undefined && LOCKED.includes(code)) {
    reason = "The Troop folder cannot be written.";
    advice = "Check the permissions of the Troop folder.";
  } else if (info.kind === "checksum") {
    reason = "The download does not match its checksum.";
    advice = "";
  } else if (info.kind === "release") {
    reason = "The release file is not a usable Troop build.";
    advice = "Try again later.";
  } else if (info.kind === "tar") {
    reason = "The download could not be unpacked.";
    advice = "";
  } else if (status !== undefined) {
    reason = `GitHub answered ${status}.`;
    advice = status === 404 ? "The release or its file is not on GitHub yet." : "Try again later.";
  } else {
    reason = "Something unexpected went wrong.";
    advice = "If it keeps failing, copy the details.";
  }
  const details = [
    `step ${step}`,
    build === undefined ? "" : `build ${build}`,
    `platform ${process.platform}`,
    status === undefined ? "" : `HTTP ${status}`,
    code && /^[A-Z0-9_]+$/.test(code) ? `code ${code}` : "",
    `time ${new Date().toISOString()}`,
  ]
    .filter(Boolean)
    .join("\n");
  return { step, reason, advice, details };
}

const buildOf = (tag: unknown): number | null => {
  const match = typeof tag === "string" ? /^build-(\d{1,6})$/.exec(tag) : null;
  return match?.[1] ? Number(match[1]) : null;
};

const limited = (res: Response) =>
  (res.status === 403 || res.status === 429) &&
  (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after"));

function rateLimit(res: Response): UpdateError {
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  const after = Number(res.headers.get("retry-after"));
  const at = reset > 0 ? reset * 1000 : after > 0 ? Date.now() + after * 1000 : undefined;
  return new UpdateError("GitHub is limiting requests.", { kind: "rate", status: res.status, reset: at });
}

/** When the API is limited: the release page redirects to the newest tag, which needs no API quota. */
async function viaReleasePage(source: Source, res: Response): Promise<number | null> {
  if (!source.latest) throw rateLimit(res);
  const page = await fetch(source.latest, {
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const location = page?.headers.get("location") ?? "";
  await page?.body?.cancel();
  const tag = /\/releases\/tag\/([^/?#]+)/.exec(location)?.[1];
  if (tag === undefined) throw rateLimit(res);
  return buildOf(tag);
}

/** The build number of the newest release, or null when that release is not a Troop build. */
export async function latestBuild(source: Source = SOURCE, waits: number[] = DEFAULT_WAITS): Promise<number | null> {
  return retry(async () => {
    const res = await fetch(`${source.api}/repos/${REPO}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      if (limited(res)) return viaReleasePage(source, res);
      throw new UpdateError(`GitHub answered ${res.status}.`, { status: res.status });
    }
    const { tag_name: tag } = (await res.json()) as { tag_name?: unknown };
    return buildOf(tag);
  }, waits);
}

async function text(url: string): Promise<string> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new UpdateError(`The release answered ${res.status}.`, { status: res.status });
  return res.text();
}

/** Where the bytes of a download go. Tests replace it to make a disk fail. */
export type Sink = (file: string, flags: "w" | "a") => Writable;
const toFile: Sink = (file, flags) => createWriteStream(file, { flags });

/**
 * Streams the archive into `file`. A file that is already partly there is continued with a Range request when the
 * server allows it, and started again when it does not. A stall (no bytes for `stallMs`) ends the try as a timeout.
 */
async function fetchInto(
  url: string,
  file: string,
  stallMs: number,
  sink: Sink,
  onBytes: (received: number, total?: number) => void,
): Promise<void> {
  const controller = new AbortController();
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const kick = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      controller.abort();
    }, stallMs);
  };
  kick();
  // The bytes in the file, and where this try's own bytes start: a connection lost after some arrived is a cut.
  let received = 0;
  let start = 0;
  try {
    let have = existsSync(file) ? statSync(file).size : 0;
    const ask = (from: number) =>
      fetch(url, {
        headers: from > 0 ? { ...headers, range: `bytes=${from}-` } : headers,
        signal: controller.signal,
      });
    let res = await ask(have);
    if (res.status === 416) {
      await res.body?.cancel();
      rmSync(file, { force: true });
      have = 0;
      res = await ask(0);
    }
    let total: number | undefined;
    let append = false;
    if (res.status === 206) {
      const range = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(res.headers.get("content-range") ?? "");
      if (!range || Number(range[1]) !== have) {
        // The server did not continue where the file stops: start again on the next try.
        await res.body?.cancel();
        rmSync(file, { force: true });
        throw new UpdateError("The download restarted.", { kind: "cut", transient: true });
      }
      total = range[2] === "*" ? undefined : Number(range[2]);
      append = true;
    } else if (res.ok) {
      // A server that ignores Range sends everything again: the file starts over.
      have = 0;
      const length = Number(res.headers.get("content-length"));
      total = length > 0 ? length : undefined;
    } else {
      await res.body?.cancel();
      throw new UpdateError(`The download answered ${res.status}.`, { status: res.status });
    }
    if (!res.body) throw new UpdateError("The download was empty.", { kind: "cut", transient: true });

    received = have;
    start = have;
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        received += chunk.length;
        kick();
        onBytes(received, total);
        done(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
      counter,
      sink(file, append ? "a" : "w"),
      { signal: controller.signal },
    );
    if (total !== undefined && received < total)
      throw new UpdateError("The download was cut short.", { kind: "cut", transient: true });
  } catch (e) {
    if (stalled) throw new UpdateError("The download stalled.", { kind: "timeout", transient: true });
    // The connection dropped after bytes of this try arrived: a cut, not an unreachable GitHub.
    const code = codeOf(e);
    if (received > start && code !== undefined && CONNECT.test(code))
      throw new UpdateError("The download was cut short.", { kind: "cut", transient: true, code });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function untar(cwd: string, name: string): Promise<void> {
  const tar =
    process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  return new Promise((done, fail) => {
    const child = spawn(tar, ["-xzf", name], { cwd, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    child.once("error", () => fail(new UpdateError("The download could not be unpacked.", { kind: "tar" })));
    child.once("exit", (code) => {
      if (code === 0) return done();
      if (/No space left|ENOSPC|disk full/i.test(stderr))
        return fail(new UpdateError("The disk is full.", { kind: "tar", code: "ENOSPC" }));
      if (/Permission denied|Access is denied/i.test(stderr))
        return fail(new UpdateError("The Troop folder cannot be written.", { kind: "tar", code: "EACCES" }));
      fail(new UpdateError("The download could not be unpacked.", { kind: "tar" }));
    });
  });
}

/** Renames a folder, waiting and trying again while Windows says a file in it is locked. */
async function moveFolder(
  from: string,
  to: string,
  rename: (from: string, to: string) => void,
  waits: number[],
): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      rename(from, to);
      return;
    } catch (e) {
      const wait = waits[i];
      if (wait === undefined || !LOCKED.includes(codeOf(e) ?? "")) throw e;
      await sleep(wait);
    }
  }
}

export interface InstallOptions {
  onProgress?: (p: Progress) => void;
  waits?: number[];
  stallMs?: number;
  sink?: Sink;
  rename?: (from: string, to: string) => void;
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
  opts: InstallOptions = {},
): Promise<void> {
  if (!Number.isSafeInteger(build) || build < 1 || build > 999999) throw new UpdateError("That is not a Troop build.");
  if (build === current.version || build === current.previous) throw new UpdateError("That version is in use.");
  const { onProgress, waits = DEFAULT_WAITS, stallMs = STALL_MS, sink = toFile, rename = renameSync } = opts;
  const name = `muster-${platform}-x64.tar.gz`;
  const url = `${source.downloads}/build-${build}/${name}`;
  const tmp = join(root, "tmp");
  onProgress?.({ step: "download" });
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(tmp, { recursive: true });
  try {
    const expected = (await retry(() => text(`${url}.sha256`), waits)).trim().split(/\s+/)[0] ?? "";
    if (!/^[0-9a-f]{64}$/.test(expected))
      throw new UpdateError("The release has no usable checksum.", { kind: "release" });
    const file = join(tmp, name);
    const download = () =>
      retry(
        () =>
          fetchInto(url, file, stallMs, sink, (received, total) =>
            onProgress?.({ step: "download", received, ...(total !== undefined && { total }) }),
          ),
        waits,
      );
    await download();
    onProgress?.({ step: "verify" });
    if ((await sha256Of(file)) !== expected) {
      // A bad copy is downloaded once more from zero before the install gives up.
      rmSync(file, { force: true });
      onProgress?.({ step: "download" });
      await download();
      onProgress?.({ step: "verify" });
      if ((await sha256Of(file)) !== expected)
        throw new UpdateError("The download does not match its checksum. Try again later.", { kind: "checksum" });
    }

    onProgress?.({ step: "unpack" });
    await untar(tmp, name);

    const from = join(tmp, "muster", "versions", folderOf(build));
    const info: { build?: unknown } = existsSync(join(from, "version.json"))
      ? (JSON.parse(readFileSync(join(from, "version.json"), "utf8")) as { build?: unknown })
      : {};
    if (info.build !== build)
      throw new UpdateError("The download is not the Troop build it says it is.", { kind: "release" });

    const to = join(root, "versions", folderOf(build));
    // Left over from an earlier try; the running ones are never this.
    rmSync(to, { recursive: true, force: true, maxRetries: 5 });
    mkdirSync(join(root, "versions"), { recursive: true });
    await moveFolder(from, to, rename, opts.waits ?? RENAME_WAITS);
    writeState(root, { version: build, previous: current.version, pending: true });
  } finally {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // Never hides the error that ended the install.
    }
  }
}
