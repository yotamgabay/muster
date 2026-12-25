/** Recordings: the sound file, and the process that turns it into a transcript. */
import { spawn } from "node:child_process";
import { closeSync, constants, ftruncateSync, mkdirSync, openSync, rmSync, statSync, writeSync } from "node:fs";
import { availableParallelism, constants as os, setPriority } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Report, Spoken } from "../../worker/transcribe";
import { DIR, getMode, type Mode } from "../db";
import type { Transcript } from "../types";
import { getMeeting, saveTranscript, setRecording } from "./store";

/** 16 kHz mono, 16 bit: what the speech model listens to, and about 115 MB an hour. */
export const RATE = 16_000;
export const MAX_BYTES = 6 * 3600 * RATE * 2;

export const soundFile = (id: number, mode: Mode = getMode()) => join(DIR, "sound", `${mode}-${id}.pcm`);

/** Writing at a given place makes a repeated request harmless. A gap means that a piece got lost. */
export function writeSound(id: number, offset: number, bytes: Uint8Array): boolean {
  const file = soundFile(id);
  mkdirSync(join(DIR, "sound"), { recursive: true, mode: 0o700 });
  const fd = openSync(file, constants.O_RDWR | constants.O_CREAT, 0o600);
  try {
    if (offset > statSync(file).size) return false;
    // SQLite gives the number of a deleted meeting out again, so a new recording starts from nothing.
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
export const deleteSound = (id: number) => rmSync(soundFile(id), { force: true });

/** Speakers are numbered from 1, in the order they are first heard. */
export function toTranscript(segments: Spoken[], seconds: number): Transcript {
  const speakers = [...new Set(segments.map((s) => s.speaker))];
  return {
    voices: speakers.map((_, i) => `Speaker ${i + 1}`),
    lines: segments.map((s) => ({ voice: speakers.indexOf(s.speaker), at: s.start, text: s.text })),
    seconds: Math.round(seconds),
  };
}

/** How to stop each job. Global, because pages can get their own copy of this module. */
const shared = globalThis as { musterJobs?: Map<string, () => void> };
shared.musterJobs ??= new Map();
const running = shared.musterJobs;

/** Runs beside other work: half of the processor, and behind everything the lead is doing. */
export function transcribe(id: number, people: number): Promise<void> {
  const mode = getMode();
  setRecording(mode, id, { state: "working", people, stage: "models", share: 0, message: "" });
  const root = /*turbopackIgnore: true*/ process.cwd();
  const threads = Math.max(2, Math.min(6, Math.floor(availableParallelism() / 2)));
  const args = ["--no-warnings", "--use-system-ca", join(root, "src", "worker", "transcribe.ts")];
  const child = spawn(
    process.execPath,
    [...args, soundFile(id, mode), join(DIR, "models"), String(people), String(threads)],
    // Companies often reach the internet through a proxy; Node only looks at it when told to.
    {
      cwd: root,
      env: { ...process.env, NODE_OPTIONS: "", NODE_USE_ENV_PROXY: "1" },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  try {
    if (child.pid) setPriority(child.pid, os.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not allowed here; it just runs at normal priority.
  }
  const name = `${mode}-${id}`;
  let stopped = false;
  running.set(name, () => {
    stopped = true;
    child.kill();
  });
  let problem = "The speech engine stopped unexpectedly.";
  let ready = false;
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const r = JSON.parse(line) as Report;
      if (stopped) return;
      if ("error" in r) problem = r.error;
      else if ("stage" in r) setRecording(mode, id, { stage: r.stage, share: r.share });
      else {
        saveTranscript(mode, id, toTranscript(r.segments, r.seconds));
        ready = true;
      }
    } catch {
      problem = "The transcript could not be saved.";
    }
  });
  return new Promise((ok) => {
    const end = () => {
      running.delete(name);
      if (!ready) setRecording(mode, id, { state: "failed", message: stopped ? "Stopped." : problem });
      ok();
    };
    child.on("close", end);
    child.on("error", end);
  });
}
export function stopTranscribing(id: number) {
  running.get(`${getMode()}-${id}`)?.();
}

/** A meeting that can still take in sound. */
export function takesSound(id: number, state: string | undefined): boolean {
  return state === "recording" && getMeeting(id) !== null;
}
