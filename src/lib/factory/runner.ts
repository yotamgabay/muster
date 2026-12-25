/**
 * Carries runs forward, one at a time so cost stays predictable. Each finished step is saved before the
 * next begins, so closing Muster loses at most the step in progress.
 */
import { AgentError, runAgent } from "./agent";
import { assign, echoed } from "./answers";
import { runCheck } from "./checks";
import { listApps, nextStep } from "./rein";
import {
  addStep,
  getFactorySettings,
  getRun,
  listArtifacts,
  listSteps,
  moveRun,
  nextQueued,
  requeueInterrupted,
  saveArtifact,
  updateRun,
} from "./store";
import type { Actor, AnswerValue, Ask, FactorySettings, Run } from "./types";
import { closeWorkspace, commitAll, diff, mergeInto, openPull, openWorkspace, readNotes, writeNote } from "./workspace";

/** Next.js can load this file more than once in a process, so the live state sits on globalThis. */
interface Live {
  busy: boolean;
  current: { id: number; stop: AbortController } | null;
}
const holder = globalThis as typeof globalThis & { musterFactory?: Live };
holder.musterFactory ??= { busy: false, current: null };
const live = holder.musterFactory;

const MAX_STEPS = 80;
/** Programs start their last words with this when the goal was not reached. */
const GAVE_UP = "Stop:";

type Placed = Run & { workspace: string; branch: string; baseBranch: string; baseCommit: string };
const isPlaced = (r: Run): r is Placed => !!(r.workspace && r.branch && r.baseBranch && r.baseCommit);

/** Starts work if none is going on. Safe to call at any time. */
export function wake() {
  if (live.busy) return;
  live.busy = true;
  void (async () => {
    try {
      for (let run = nextQueued(); run; run = nextQueued()) {
        if (moveRun(run.id, ["queued"], "running", "")) await carry(run.id);
      }
    } finally {
      live.busy = false;
    }
  })();
}

export function resumeAfterRestart() {
  if (live.busy) return;
  requeueInterrupted();
  wake();
}

async function carry(id: number) {
  const stop = new AbortController();
  live.current = { id, stop };
  try {
    await advance(id, stop.signal);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Something went wrong.";
    // A run that the lead stopped keeps that status.
    moveRun(id, ["running"], "failed", message);
  } finally {
    await keepNotes(id).catch(() => {});
    live.current = null;
  }
}

async function place(run: Run, s: FactorySettings): Promise<Placed> {
  if (isPlaced(run)) return run;
  // An app with a "branch" input works on that branch instead of a fresh one from the current commit.
  const w = await openWorkspace(run.repo, run.id, run.title, run.inputs.branch);
  updateRun(run.id, { workspace: w.path, branch: w.branch, baseBranch: w.baseBranch, baseCommit: w.baseCommit });
  const request = Object.entries(run.inputs).map(([k, v]) => `## ${k}\n\n${v}`);
  writeNote(w.path, "request.md", `# ${run.title}\n\n${request.join("\n\n")}\n`);
  writeNote(w.path, "direction.md", s.direction.trim() || "The team lead has not written any standing decisions.");
  return { ...run, workspace: w.path, ...w };
}

async function advance(id: number, signal: AbortSignal) {
  let isSetUp = false;
  for (let i = 0; i < MAX_STEPS; i++) {
    const saved = getRun(id);
    if (saved?.status !== "running") return;
    const settings = getFactorySettings();
    const run = await place(saved, settings);
    const next = await nextStep(run);
    if (next.kind === "error") throw new Error(next.message);
    if (next.kind === "done") return finish(run, next.text);
    updateRun(id, { clock: next.clock });

    const ask = next.ask;
    const said = echoed(ask);
    if (said !== null) {
      updateRun(id, { answers: { ...run.answers, [ask.key]: said } });
      continue;
    }
    const job = assign(ask);
    if (job.actor === "you") {
      await keepNotes(id);
      updateRun(id, { pending: ask });
      moveRun(id, ["running"], "waiting");
      return;
    }
    if (run.costUsd >= settings.budgetUsd) {
      throw new Error(
        `This run reached its limit of $${settings.budgetUsd}. Raise the limit in Factory settings to go on.`,
      );
    }

    const patch = await diff(run.workspace, run.baseCommit);
    writeNote(run.workspace, "diff.patch", patch);
    const started = Date.now();
    const record = (actor: Actor, model: string | null, answer: AnswerValue, note: string, costUsd: number) => {
      addStep({
        runId: id,
        key: ask.key,
        actor,
        model,
        instruction: job.task,
        answer,
        note,
        ms: Date.now() - started,
        costUsd,
      });
      updateRun(id, { answers: { ...run.answers, [ask.key]: answer }, costUsd: run.costUsd + costUsd });
    };

    if (job.check) {
      const r = await runCheck(job.check, { path: run.workspace, settings, patch, isSetUp, signal });
      if (signal.aborted) return;
      isSetUp = r.isSetUp;
      await commitAll(run.workspace, `${run.title}\n\nAutomatic fixes`);
      record("host", null, r.ok, r.note, 0);
      continue;
    }
    const model = job.actor === "strong" ? settings.strongModel : settings.lightModel;
    const reply = await askAgent(run, ask, { ...job, model, signal, budgetUsd: settings.budgetUsd - run.costUsd });
    record(job.actor, model, reply.answer, reply.note, reply.costUsd);
    if (job.writes) await commitAll(run.workspace, `${run.title}\n\n${reply.note}`);
  }
  throw new Error(`The program took more than ${MAX_STEPS} steps.`);
}

interface Job {
  task: string;
  writes: boolean;
  model: string;
  budgetUsd: number;
  signal: AbortSignal;
}
/** One more try after a failure, because a light model sometimes misses the answer format. */
async function askAgent(run: Placed, ask: Ask, job: Job) {
  let spent = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await runAgent({ ...job, ask, cwd: run.workspace, budgetUsd: Math.max(0.05, job.budgetUsd - spent) });
      return { ...r, costUsd: r.costUsd + spent };
    } catch (e) {
      spent += e instanceof AgentError ? e.costUsd : 0;
      if (attempt >= 2 || job.signal.aborted || spent >= job.budgetUsd) {
        updateRun(run.id, { costUsd: run.costUsd + spent });
        throw e;
      }
    }
  }
}

async function finish(run: Placed, text: string) {
  const app = (await listApps()).find((a) => a.name === run.app);
  const patch = await diff(run.workspace, run.baseCommit);
  writeNote(run.workspace, "diff.patch", patch);
  await keepNotes(run.id);
  if (gaveUp(text)) throw new Error(text.slice(GAVE_UP.length).trim());
  if (app?.changesCode && patch.trim()) {
    await commitAll(run.workspace, run.title);
    moveRun(run.id, ["running"], "ready", text);
    return;
  }
  if (moveRun(run.id, ["running"], "done", text)) await leave(run);
}

async function keepNotes(id: number) {
  const run = getRun(id);
  if (!run?.workspace) return;
  for (const a of readNotes(run.workspace)) saveArtifact(id, a);
}

async function leave(run: Placed) {
  await closeWorkspace(run.repo, run.workspace);
  updateRun(run.id, { workspace: null });
}

const need = (id: number): Run => {
  const run = getRun(id);
  if (!run) throw new Error("That run no longer exists.");
  return run;
};

export function stopRun(id: number) {
  if (!moveRun(id, ["queued", "running", "waiting"], "stopped", "You stopped this run.")) return;
  if (live.current?.id === id) live.current.stop.abort();
}

const gaveUp = (text: string) => text.startsWith(GAVE_UP);

/**
 * Goes on from the step that failed. Finished steps are not paid for again. When the program itself gave up,
 * the last agent gets another go, because the same answers would only lead to the same ending.
 */
export async function retryRun(id: number) {
  if (live.current?.id === id) throw new Error("The last step is still closing. Try again in a moment.");
  const run = need(id);
  if (!run.workspace && Object.keys(run.answers).length) {
    throw new Error("This run was set aside, so it cannot go on. Start a new one.");
  }
  const next = await nextStep(run);
  if (next.kind === "done" && gaveUp(next.text)) {
    const last = listSteps(id).findLast((s) => s.actor === "light" || s.actor === "strong");
    const keys = Object.keys(run.answers);
    const kept = last ? keys.slice(0, keys.indexOf(last.key)) : [];
    // The clock belongs to the old attempt. A new one starts with the next step.
    updateRun(id, { answers: Object.fromEntries(kept.map((k) => [k, run.answers[k] ?? ""])), clock: null });
  }
  if (moveRun(id, ["failed", "stopped"], "queued", "")) wake();
}

export async function mergeRun(id: number) {
  const run = need(id);
  if (run.status !== "ready" || !isPlaced(run)) throw new Error("This run has nothing to merge.");
  await mergeInto(run.repo, run, run.title);
  moveRun(id, ["ready"], "merged");
  await leave(run);
}

/** For teams that land work through pull requests. The run stays ready, because the pull request may still change. */
export async function openPullRequest(id: number): Promise<string> {
  const run = need(id);
  if (run.status !== "ready" || !isPlaced(run)) throw new Error("This run has nothing to send.");
  if (run.pullUrl) return run.pullUrl;
  const plan = listArtifacts(id).find((a) => a.name === "plan.md")?.content ?? run.outcome;
  const pullUrl = await openPull(run.workspace, run, run.title, plan);
  updateRun(id, { pullUrl });
  return pullUrl;
}

/** Clears the working copy. The commits stay on the run's branch, so nothing is lost. */
export async function setAside(id: number) {
  const run = need(id);
  if (!isPlaced(run) || !["ready", "failed", "stopped"].includes(run.status)) {
    throw new Error("This run cannot be set aside now.");
  }
  if (live.current?.id === id) throw new Error("The last step is still closing. Try again in a moment.");
  await commitAll(run.workspace, `${run.title} (unfinished)`);
  await leave(run);
  moveRun(id, ["ready", "failed", "stopped"], "stopped", `Set aside. The work is kept on the branch ${run.branch}.`);
}
