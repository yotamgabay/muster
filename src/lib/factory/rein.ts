/** Talks to the `rein` command. Rein decides the steps; this module only asks "what is next?". */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { exec } from "./exec";
import type { AnswerField, Ask, FactoryApp, Next, Run } from "./types";

const HOME = process.cwd();
/** Cargo installs here, which is often missing from the PATH of an app that was not started in a terminal. */
const CARGO = join(homedir(), ".cargo/bin/rein");
const BIN = existsSync(CARGO) ? CARGO : "rein";

export const REIN_MISSING = "Rein is not installed. Run: cargo install rein --locked";

async function rein(args: string[], input?: string): Promise<string> {
  // Muster keeps its own record of every run, so Rein's plain-text log is switched off.
  const r = await exec(BIN, args, { cwd: HOME, input, env: { ...process.env, REIN_RUNS_DIR: "" } });
  if (r.problem === "missing") throw new Error(REIN_MISSING);
  if (!r.stdout.trim()) throw new Error(r.stderr.trim() || "Rein gave no answer.");
  return r.stdout;
}

const APP_NAME = /^[a-z][a-z0-9-]{0,40}$/;
const folder = (app: string) => {
  if (!APP_NAME.test(app)) throw new Error("Unknown app.");
  return join(HOME, "rein", app);
};

interface Listed {
  name: string;
  description: string;
  path: string;
}
interface Described {
  inputs: { name: string; type: string; description: string }[];
}
interface Manifest {
  muster?: { title?: string; stage?: string; changesCode?: boolean; hidden?: boolean };
}

export async function listApps(): Promise<FactoryApp[]> {
  const listed = JSON.parse(await rein(["list", "--json"])) as Listed[];
  const apps = await Promise.all(
    listed
      .filter((x) => APP_NAME.test(x.name) && existsSync(join(folder(x.name), "package.json")))
      .map(async (x) => {
        const { muster } = JSON.parse(readFileSync(join(folder(x.name), "package.json"), "utf8")) as Manifest;
        if (muster?.hidden) return [];
        const { inputs } = JSON.parse(await rein(["describe", "--root", folder(x.name)])) as Described;
        const app: FactoryApp = {
          name: x.name,
          title: muster?.title ?? x.name,
          description: x.description,
          stage: muster?.stage ?? "Other",
          inputs: inputs.filter((p) => p.type === "string").map((p) => ({ name: p.name, description: p.description })),
          changesCode: muster?.changesCode ?? false,
        };
        return [app];
      }),
  );
  return apps.flat();
}

interface StepResponse {
  kind: "question" | "request" | "done" | "error";
  key: string;
  instruction?: string;
  message?: string;
  clock?: unknown;
  type?: Ask["type"];
  options?: string[] | null;
  description?: string;
  response?: { type: Ask["type"]; options: string[] | null; description: string; fields?: AnswerField[] };
}

/** Pure from Rein's side: the same answers always lead to the same next step. */
export async function nextStep(run: Pick<Run, "app" | "inputs" | "answers" | "clock">): Promise<Next> {
  const request = { version: 1, inputs: run.inputs, answers: run.answers, ...(run.clock ? { clock: run.clock } : {}) };
  const s = JSON.parse(
    await rein(["step", "--root", folder(run.app), "--stdin"], JSON.stringify(request)),
  ) as StepResponse;
  if (s.kind === "done") return { kind: "done", text: s.instruction ?? "" };
  if (s.kind === "error") return { kind: "error", message: s.message ?? "The program has an error." };
  const shape = s.response ?? {
    type: s.type ?? "boolean",
    options: s.options ?? null,
    description: s.description ?? "",
  };
  const ask: Ask = {
    key: s.key,
    instruction: s.instruction ?? "",
    question: shape.description,
    type: shape.type,
    options: shape.options,
    fields: s.response?.fields ?? [],
  };
  return { kind: "ask", ask, clock: s.clock ?? null };
}
