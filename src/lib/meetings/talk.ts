/** Talking to Shlomi: the sound is heard by the meeting's speech model on this computer, and only the words come back. */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Report } from "../../worker/transcribe";
import { DIR, getSettings } from "../db";
import { RECORDED } from "./recording";

/** One talk at a time, for the whole computer. Global, because pages can get their own copy of this module. */
const shared = globalThis as { musterTalking?: boolean };
export const talking = (): boolean => shared.musterTalking === true;

/** A talk that takes longer than this is stopped. */
const LIMIT_MS = 120_000;

export type Heard = { text: string } | { error: string };

/**
 * Hears one talk (16 kHz, 16 bit, mono) in a worker of its own, which goes away when the answer is given. Nothing is
 * written to disk. Aborting the signal stops the worker.
 */
export function hearSaid(bytes: Uint8Array, signal: AbortSignal): Promise<Heard> {
  shared.musterTalking = true;
  return new Promise((done) => {
    const root = /*turbopackIgnore: true*/ process.cwd();
    const child = spawn(
      process.execPath,
      [
        "--no-warnings",
        "--use-system-ca",
        join(root, "src", "worker", "transcribe.ts"),
        "--say",
        join(DIR, "models"),
        getSettings(RECORDED).wordsModel,
      ],
      {
        cwd: root,
        env: { ...process.env, NODE_OPTIONS: "", NODE_USE_ENV_PROXY: "1" },
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    let answer: Heard | null = null;
    createInterface({ input: child.stdout as NodeJS.ReadableStream }).on("line", (line) => {
      try {
        const r = JSON.parse(line) as Report;
        if ("said" in r) answer = { text: r.said };
        else if ("error" in r) answer = { error: r.error };
      } catch {
        // Not a report: nothing to read.
      }
    });
    const stop = () => child.kill();
    const timer = setTimeout(stop, LIMIT_MS);
    let settled = false;
    const end = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      shared.musterTalking = false;
      done(answer ?? { error: "The speech engine stopped unexpectedly." });
    };
    child.on("close", end);
    child.on("error", end);
    // The worker may be gone already; a write to it then is nothing to report.
    child.stdin?.on("error", () => {});
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    child.stdin?.end(bytes);
  });
}
