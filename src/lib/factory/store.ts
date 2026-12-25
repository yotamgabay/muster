/** The only place that touches the factory's SQL. It has its own file, apart from team data. */
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AnswerValue, Artifact, Ask, FactorySettings, Run, RunStatus, Step } from "./types";

const DIR = process.env.MUSTER_DATA_DIR ?? join(/*turbopackIgnore: true*/ process.cwd(), "data");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS run (id INTEGER PRIMARY KEY, app TEXT NOT NULL, title TEXT NOT NULL, inputs TEXT NOT NULL, status TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '{}', clock TEXT NOT NULL DEFAULT 'null', pending TEXT NOT NULL DEFAULT 'null', outcome TEXT NOT NULL DEFAULT '', repo TEXT NOT NULL, workspace TEXT, branch TEXT, baseBranch TEXT, baseCommit TEXT, pullUrl TEXT, costUsd REAL NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS step (id INTEGER PRIMARY KEY, runId INTEGER NOT NULL REFERENCES run(id) ON DELETE CASCADE, key TEXT NOT NULL, actor TEXT NOT NULL, model TEXT, instruction TEXT NOT NULL, answer TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', ms INTEGER NOT NULL, costUsd REAL NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS artifact (runId INTEGER NOT NULL REFERENCES run(id) ON DELETE CASCADE, name TEXT NOT NULL, content TEXT NOT NULL, PRIMARY KEY (runId, name));
CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

let opened: DatabaseSync | null = null;
function db(): DatabaseSync {
  if (opened) return opened;
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const file = join(DIR, "factory.db");
  const d = new DatabaseSync(file);
  chmodSync(file, 0o600);
  d.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  d.exec(SCHEMA);
  opened = d;
  return d;
}

const now = () => new Date().toISOString();

const JSON_COLUMNS = ["inputs", "answers", "clock", "pending"] as const;
const toRun = (row: Record<string, unknown>): Run => {
  const run: Record<string, unknown> = { ...row };
  for (const c of JSON_COLUMNS) run[c] = JSON.parse(String(row[c]));
  return run as unknown as Run;
};

export type NewRun = Pick<Run, "app" | "title" | "inputs" | "repo">;
export function createRun(r: NewRun): number {
  const at = now();
  const { lastInsertRowid } = db()
    .prepare(
      "INSERT INTO run (app, title, inputs, status, repo, createdAt, updatedAt) VALUES (?, ?, ?, 'queued', ?, ?, ?)",
    )
    .run(r.app, r.title, JSON.stringify(r.inputs), r.repo, at, at);
  return Number(lastInsertRowid);
}

export function getRun(id: number): Run | null {
  const row = db().prepare("SELECT * FROM run WHERE id = ?").get(id);
  return row ? toRun(row) : null;
}

export function listRuns(limit = 50): Run[] {
  return db().prepare("SELECT * FROM run ORDER BY id DESC LIMIT ?").all(limit).map(toRun);
}

export function nextQueued(): Run | null {
  const row = db().prepare("SELECT * FROM run WHERE status = 'queued' ORDER BY updatedAt, id LIMIT 1").get();
  return row ? toRun(row) : null;
}

type Editable = Omit<Run, "id" | "app" | "inputs" | "repo" | "createdAt" | "updatedAt">;
const EDITABLE: readonly (keyof Editable)[] = [
  "title",
  "status",
  "answers",
  "clock",
  "pending",
  "outcome",
  "workspace",
  "branch",
  "baseBranch",
  "baseCommit",
  "pullUrl",
  "costUsd",
];
export function updateRun(id: number, change: Partial<Editable>) {
  const keys = EDITABLE.filter((k) => k in change);
  if (!keys.length) return;
  const isJson = (k: string) => (JSON_COLUMNS as readonly string[]).includes(k);
  const values = keys.map((k) =>
    isJson(k) ? JSON.stringify(change[k] ?? null) : (change[k] as string | number | null),
  );
  db()
    .prepare(`UPDATE run SET ${keys.map((k) => `${k} = ?`).join(", ")}, updatedAt = ? WHERE id = ?`)
    .run(...values, now(), id);
}

/** Changes the status only when it is still one of `from`, so two clicks or a late step cannot both win. */
export function moveRun(id: number, from: readonly RunStatus[], to: RunStatus, outcome?: string): boolean {
  const { changes } = db()
    .prepare(
      `UPDATE run SET status = ?, outcome = COALESCE(?, outcome), updatedAt = ? WHERE id = ? AND status IN (${from.map(() => "?").join(", ")})`,
    )
    .run(to, outcome ?? null, now(), id, ...from);
  return changes > 0;
}

/** A waiting run takes the lead's answer and goes back in the queue, in one move. */
export function settlePending(run: Run, ask: Ask, value: AnswerValue): boolean {
  const { changes } = db()
    .prepare(
      "UPDATE run SET answers = ?, pending = 'null', status = 'queued', updatedAt = ? WHERE id = ? AND status = 'waiting' AND pending = ?",
    )
    .run(JSON.stringify({ ...run.answers, [ask.key]: value }), now(), run.id, JSON.stringify(ask));
  return changes > 0;
}

/** Runs that were mid-step when Muster closed go back in the queue. Their finished steps are kept. */
export function requeueInterrupted() {
  db().prepare("UPDATE run SET status = 'queued' WHERE status = 'running'").run();
}

export function addStep(s: Omit<Step, "id" | "at">) {
  db()
    .prepare(
      "INSERT INTO step (runId, key, actor, model, instruction, answer, note, ms, costUsd, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(s.runId, s.key, s.actor, s.model, s.instruction, JSON.stringify(s.answer), s.note, s.ms, s.costUsd, now());
}
export function listSteps(runId: number): Step[] {
  return db()
    .prepare("SELECT * FROM step WHERE runId = ? ORDER BY id")
    .all(runId)
    .map((r) => ({ ...r, answer: JSON.parse(String(r.answer)) }) as unknown as Step);
}

export function saveArtifact(runId: number, a: Artifact) {
  db()
    .prepare("INSERT INTO artifact VALUES (?, ?, ?) ON CONFLICT (runId, name) DO UPDATE SET content = excluded.content")
    .run(runId, a.name, a.content);
}
export function listArtifacts(runId: number): Artifact[] {
  return db()
    .prepare("SELECT name, content FROM artifact WHERE runId = ? ORDER BY name")
    .all(runId) as unknown as Artifact[];
}

const DEFAULTS: FactorySettings = {
  repo: process.cwd(),
  setupCommand: "npm ci --prefer-offline --no-audit --no-fund",
  fixCommand: "npm run fix --if-present",
  checkCommand: "npm run check",
  auditCommand: "npm audit --audit-level=high",
  appUrl: "http://localhost:3000",
  lightModel: "haiku",
  strongModel: "opus",
  budgetUsd: 3,
  direction: "",
};
export function getFactorySettings(): FactorySettings {
  const rows = db().prepare("SELECT key, value FROM setting").all();
  const saved = Object.fromEntries(rows.map((r) => [String(r.key), JSON.parse(String(r.value))]));
  return { ...DEFAULTS, ...saved };
}
export function saveFactorySettings(change: Partial<FactorySettings>) {
  const put = db().prepare("INSERT INTO setting VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  for (const [k, v] of Object.entries(change)) put.run(k, JSON.stringify(v));
}
