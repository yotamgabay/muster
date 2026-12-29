/** Recordings: the sound file, and the process that turns it into a transcript. */
import { spawn } from "node:child_process";
import {
  closeSync,
  constants,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { availableParallelism, constants as os, setPriority } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Report, Spoken } from "../../worker/transcribe";
import { DIR, getMode, getSettings, type Mode } from "../db";
import type { Transcript, VoicePrint } from "../types";
import { getMeeting, getRecording, openRecordings, saveTranscript, setRecording } from "./store";

/** 16 kHz mono, 16 bit: what the speech model listens to, and about 115 MB an hour. */
export const RATE = 16_000;
export const MAX_BYTES = 6 * 3600 * RATE * 2;
/** Recordings are only made in the live data (see checkAbout), and keep going there when the screen switches. */
export const RECORDED: Mode = "live";

export const soundFile = (id: number, mode: Mode = getMode()) => join(DIR, "sound", `${mode}-${id}.pcm`);

/** Writing at a given place makes a repeated request harmless. A gap means that a piece got lost. */
export function writeSound(id: number, offset: number, bytes: Uint8Array, mode: Mode = getMode()): boolean {
  const file = soundFile(id, mode);
  mkdirSync(join(DIR, "sound"), { recursive: true, mode: 0o700 });
  const fd = openSync(file, constants.O_RDWR | constants.O_CREAT, 0o600);
  try {
    if (offset > statSync(file).size) return false;
    // Offset 0 starts a new recording, so whatever was written under this number before is dropped.
    if (offset === 0) ftruncateSync(fd, 0);
    writeSync(fd, bytes, 0, bytes.length, offset);
    return true;
  } finally {
    closeSync(fd);
  }
}
export function soundBytes(id: number, mode?: Mode): number {
  return statSync(soundFile(id, mode), { throwIfNoEntry: false })?.size ?? 0;
}
/** The flag beside a recording that is sent while the page is hidden or on battery: no captions are made for it. */
const quietOf = (id: number, mode: Mode) => `${soundFile(id, mode)}.quiet`;
/** Sets or clears the flag. The disk is touched only when it changes. */
export function setQuiet(id: number, quiet: boolean, mode: Mode = getMode()) {
  const file = quietOf(id, mode);
  if (quiet === existsSync(file)) return;
  if (quiet) writeFileSync(file, "", { mode: 0o600 });
  else rmSync(file, { force: true });
}
export function deleteSound(id: number) {
  rmSync(soundFile(id), { force: true });
  rmSync(doneFile(soundFile(id)), { force: true });
  rmSync(quietOf(id, getMode()), { force: true });
}

/** Speakers are numbered from 1, in the order they are first heard. */
export function toTranscript(segments: Spoken[], seconds: number, prints?: (VoicePrint | null)[]): Transcript {
  const speakers = [...new Set(segments.map((s) => s.speaker))];
  return {
    voices: speakers.map((_, i) => `Speaker ${i + 1}`),
    lines: segments.map((s) => ({ voice: speakers.indexOf(s.speaker), at: s.start, text: s.text })),
    seconds: Math.round(seconds),
    // Prints come by speaker number; the voices are in the order of `speakers`.
    ...(prints ? { prints: speakers.map((s) => prints[s] ?? null) } : {}),
  };
}

/** Every running worker. Global, because pages can get their own copy of this module. */
interface Job {
  live: boolean;
  /** The last words it has made out. Kept in memory only. */
  words: string[];
  /** The utterances finished so far, and the one still being said, for the live screen. Kept in memory only. */
  lines: { at: number; text: string }[];
  now: string;
  /** The words before the names, while the names are worked out. Kept in memory only, never saved. */
  draft: { at: number; text: string }[];
  stop(): void;
  /** Takes up the result of a job that has followed the recording. */
  finish(people: number): Promise<void>;
}
const shared = globalThis as { musterJobs?: Map<string, Job> };
shared.musterJobs ??= new Map();
const running = shared.musterJobs;

const doneFile = (file: string) => `${file}.done`;

/**
 * Starts the worker behind everything the lead is doing. With `live` it follows a recording that is still going on,
 * on one core for each part, and says nothing to the database until it is asked to finish.
 */
function launch(mode: Mode, id: number, people: number, live: boolean): Job & { ended: Promise<void> } {
  const root = /*turbopackIgnore: true*/ process.cwd();
  const threads = live ? 1 : Math.max(2, Math.min(6, Math.floor(availableParallelism() / 2)));
  const args = ["--no-warnings", "--use-system-ca", join(root, "src", "worker", "transcribe.ts")];
  if (live) args.push("--live");
  const child = spawn(
    process.execPath,
    [...args, soundFile(id, mode), join(DIR, "models"), String(people), String(threads), getSettings(mode).wordsModel],
    // Companies often reach the internet through a proxy; Node only looks at it when told to.
    {
      cwd: root,
      env: { ...process.env, NODE_OPTIONS: "", NODE_USE_ENV_PROXY: "1" },
      // The open input tells a worker that waits for a recording that Troop is still there.
      stdio: [live ? "pipe" : "ignore", "pipe", "ignore"],
    },
  );
  try {
    if (child.pid) setPriority(child.pid, os.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not allowed here; it just runs at normal priority.
  }
  const name = `${mode}-${id}`;
  let finishing = !live;
  let stopped = false;
  let problem = "The speech engine stopped unexpectedly.";
  let ready = false;
  createInterface({ input: child.stdout as NodeJS.ReadableStream }).on("line", (line) => {
    try {
      const r = JSON.parse(line) as Report;
      if ("words" in r) {
        job.words = r.words;
        job.now = r.now ?? "";
        if (r.done) job.lines.push(r.done);
      }
      if (stopped || !finishing || "words" in r || "said" in r) return;
      if ("draft" in r) job.draft = r.draft;
      else if ("error" in r) problem = r.error;
      else if ("stage" in r) setRecording(mode, id, { stage: r.stage, share: r.share });
      else {
        // The names are in: the draft gives way to the transcript, which is saved as before.
        job.draft = [];
        saveTranscript(mode, id, toTranscript(r.segments, r.seconds, r.prints));
        ready = true;
      }
    } catch {
      problem = "The transcript could not be saved.";
    }
  });
  let over = false;
  const ended = new Promise<void>((ok) => {
    const end = () => {
      if (over) return;
      over = true;
      if (running.get(name) === job) running.delete(name);
      // A job that followed the recording gets a second chance from the start; see finish().
      if (finishing && !live && !ready && !stopped) setRecording(mode, id, { state: "failed", message: problem });
      ok();
    };
    child.on("close", end);
    child.on("error", end);
  });
  const job = {
    live,
    words: [] as string[],
    lines: [] as { at: number; text: string }[],
    now: "",
    draft: [] as { at: number; text: string }[],
    ended,
    stop() {
      stopped = true;
      // Gone from the map now, so that a new job can start before this process has closed.
      if (running.get(name) === job) running.delete(name);
      if (finishing && !ready) setRecording(mode, id, { state: "failed", message: "Stopped." });
      child.kill();
    },
    async finish(count: number) {
      finishing = true;
      setRecording(mode, id, { state: "working", people: count, stage: "words", share: 0, message: "" });
      writeFileSync(doneFile(soundFile(id, mode)), String(count), { mode: 0o600 });
      await ended;
      if (ready || stopped) return;
      if (getRecording(id, mode)) await transcribe(id, count, mode);
      else setRecording(mode, id, { state: "failed", message: problem });
    },
  };
  running.set(name, job);
  return job;
}

/** Writes down a meeting while it is recorded, so that little is left to do at the end. */
export function follow(id: number, people: number): void {
  // Only one meeting is recorded at a time, so an earlier follower has nobody waiting for it.
  for (const job of running.values()) if (job.live) job.stop();
  if (running.size) return; // the models of two meetings at once are too much for a laptop
  mkdirSync(join(DIR, "sound"), { recursive: true, mode: 0o700 });
  launch(getMode(), id, people, true);
}

/** The last words said in a meeting being recorded, or nothing when nobody is listening along. */
export function lastWords(id: number, mode: Mode = getMode()): string[] | undefined {
  const job = running.get(`${mode}-${id}`);
  return job?.live ? job.words : undefined;
}

/** The finished utterances from number `after` on, and the unfinished one. Nothing when nobody is listening along. */
export function liveLines(id: number, after: number, mode: Mode = getMode()) {
  const job = running.get(`${mode}-${id}`);
  return job?.live ? { now: job.now, lines: job.lines.slice(after) } : undefined;
}

/** The words before the names of a meeting being written, while the names are worked out. Nothing is saved for them. */
export function draftOf(id: number, mode: Mode = getMode()): { at: number; text: string }[] | undefined {
  const job = running.get(`${mode}-${id}`);
  return job?.draft.length ? job.draft : undefined;
}

/** Runs beside other work: half of the processor, and behind everything the lead is doing. */
export function transcribe(id: number, people: number, mode: Mode = getMode()): Promise<void> {
  const follower = running.get(`${mode}-${id}`);
  if (follower?.live) return follower.finish(people);
  // Two meetings' models at once are too much for a laptop. The recording goes on; its transcript comes later.
  for (const job of running.values()) if (job.live) job.stop();
  setRecording(mode, id, { state: "working", people, stage: "models", share: 0, message: "" });
  return launch(mode, id, people, false).ended;
}
export function stopTranscribing(id: number, mode: Mode = getMode()) {
  running.get(`${mode}-${id}`)?.stop();
}

/** A meeting that can still take in sound. */
export function takesSound(id: number, state: string | undefined, mode: Mode = getMode()): boolean {
  return state === "recording" && getMeeting(id, mode) !== null;
}

/** A recording whose sound stopped this long ago is abandoned. */
const QUIET_MS = 10 * 60_000;

/** Whether sound came in for a meeting within the last ten minutes. */
export function sounding(id: number, mode: Mode = getMode()): boolean {
  const since = Date.now() - QUIET_MS;
  return (statSync(soundFile(id, mode), { throwIfNoEntry: false })?.mtimeMs ?? 0) > since;
}

/** Whether any meeting, in either data set, is being recorded right now. */
export function recordingNow(): boolean {
  return openRecordings().some(({ mode, id }) => sounding(id, mode));
}

/** Whether a meeting is being recorded or transcribed now. A recording whose sound stopped ten minutes ago is abandoned. */
export function busy(): boolean {
  return running.size > 0 || recordingNow();
}
