/** Runs a program without a shell, with a time limit and a cap on how much output is kept. */
import { spawn } from "node:child_process";

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** Set when the program could not start or was cut off. */
  problem: "missing" | "timeout" | "stopped" | null;
}
export interface ExecOptions {
  cwd: string;
  input?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

const KEEP = 4_000_000;

export function exec(command: string, args: string[], o: ExecOptions): Promise<ExecResult> {
  return new Promise((resolve) => {
    // Its own process group, so stopping it also stops whatever it started.
    const child = spawn(command, args, { cwd: o.cwd, env: o.env ?? process.env, detached: true });
    let problem: ExecResult["problem"] = null;
    const out = { stdout: "", stderr: "" };
    const keep = (k: keyof typeof out) => (chunk: string) => {
      out[k] = (out[k] + chunk).slice(-KEEP);
    };
    child.stdout.setEncoding("utf8").on("data", keep("stdout"));
    child.stderr.setEncoding("utf8").on("data", keep("stderr"));

    const end = (why: "timeout" | "stopped") => {
      problem ??= why;
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // already gone
        }
      }
    };
    const timer = setTimeout(() => end("timeout"), o.timeoutMs ?? 60_000);
    const stop = () => end("stopped");
    o.signal?.addEventListener("abort", stop, { once: true });
    if (o.signal?.aborted) stop();

    const finish = (code: number | null) => {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", stop);
      resolve({ code, ...out, problem });
    };
    child.on("error", () => {
      problem ??= "missing";
      finish(null);
    });
    child.on("close", finish);
    child.stdin.on("error", () => {}); // the program may exit before it reads everything
    child.stdin.end(o.input ?? "");
  });
}
