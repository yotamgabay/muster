/** Shared shapes of the factory: Rein programs ("apps") carried out by agents, checks and the lead. */

export type RunStatus =
  | "queued"
  | "running"
  /** Paused on a question only the lead can answer. */
  | "waiting"
  /** Finished with code changes that the lead can merge or set aside. */
  | "ready"
  | "merged"
  | "done"
  | "failed"
  | "stopped";

/** Who carries out a step. `host` is Muster itself, so no model is involved. */
export type Actor = "light" | "strong" | "host" | "you";

export type AnswerValue = boolean | string | { [field: string]: boolean | string };

export interface AnswerField {
  name: string;
  /** boolean, union, string, or the name of a text format such as iri. */
  type: string;
  options: string[] | null;
  description: string;
}

/** What a paused program wants next. */
export interface Ask {
  key: string;
  /** What to do before answering. */
  instruction: string;
  /** The question the answer settles. */
  question: string;
  type: "boolean" | "union" | "struct";
  options: string[] | null;
  fields: AnswerField[];
}

export type Next =
  { kind: "ask"; ask: Ask; clock: unknown } | { kind: "done"; text: string } | { kind: "error"; message: string };

export interface AppInput {
  name: string;
  description: string;
}
export interface FactoryApp {
  name: string;
  title: string;
  description: string;
  /** The part of the lifecycle it helps with, such as Build. */
  stage: string;
  inputs: AppInput[];
  /** Ends in a branch that the lead can merge. Otherwise it only writes a report. */
  changesCode: boolean;
}

export interface Run {
  id: number;
  app: string;
  title: string;
  inputs: Record<string, string>;
  status: RunStatus;
  answers: Record<string, AnswerValue>;
  clock: unknown;
  /** The question that a waiting run is paused on. */
  pending: Ask | null;
  /** The program's last words, or why it failed. */
  outcome: string;
  repo: string;
  /** Folder of the run's own copy of the repository, until it is merged or set aside. */
  workspace: string | null;
  branch: string | null;
  baseBranch: string | null;
  baseCommit: string | null;
  /** Link of the pull request, once the lead opened one for this run. */
  pullUrl: string | null;
  costUsd: number;
  createdAt: string;
  updatedAt: string;
}

export interface Step {
  id: number;
  runId: number;
  key: string;
  actor: Actor;
  model: string | null;
  instruction: string;
  answer: AnswerValue;
  /** What the actor said about the work, in a sentence or two. */
  note: string;
  ms: number;
  costUsd: number;
  at: string;
}

/** A file that a run leaves for the lead, such as a plan or a review. */
export interface Artifact {
  name: string;
  content: string;
}

/** Something a run suggests to build next. */
export interface Idea {
  title: string;
  who: string;
  idea: string;
}

export interface FactorySettings {
  /** Folder of the git repository that the factory works on. */
  repo: string;
  setupCommand: string;
  /** Runs before each check, so that no agent is paid to fix formatting. */
  fixCommand: string;
  checkCommand: string;
  auditCommand: string;
  /** Where the app under development runs on this computer, so that invented users can walk through it. */
  appUrl: string;
  lightModel: string;
  strongModel: string;
  /** A run stops before its next step once it has cost this much. */
  budgetUsd: number;
  /** Standing product decisions, given to every agent. */
  direction: string;
}
