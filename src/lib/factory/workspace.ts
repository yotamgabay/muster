/**
 * Every run works in its own copy of the repository (a git worktree) outside it, so the lead's folder is
 * only touched by an explicit merge. Nothing here pushes, deletes a branch or rewrites history.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type ExecResult, exec } from "./exec";
import type { Artifact } from "./types";

const ROOT = process.env.MUSTER_WORK_DIR ?? join(homedir(), ".muster", "work");
/** Notes between steps. Never committed. */
const NOTES = ".factory";
const HIDE_NOTES = ["--", ".", `:(exclude)${NOTES}`];
/** Commits are made by Muster, not under the lead's name. */
const AUTHOR = [
  "-c",
  "user.name=Muster factory",
  "-c",
  "user.email=factory@muster.invalid",
  "-c",
  "commit.gpgsign=false",
];

export interface Workspace {
  path: string;
  branch: string;
  baseBranch: string;
  baseCommit: string;
}

/** Hooks are off: an agent could have changed the files that a repository's hooks run. */
const run = (cwd: string, args: string[]): Promise<ExecResult> =>
  exec("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, timeoutMs: 120_000 });

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await run(cwd, args);
  if (r.problem === "missing") throw new Error("Git is not installed, or the folder does not exist.");
  if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || `git ${args[0]} failed.`);
  return r.stdout.trim();
}

/** The reason a folder cannot be used, or null when it can. */
export async function repoProblem(repo: string): Promise<string | null> {
  if (!existsSync(repo) || !statSync(repo).isDirectory()) return "That folder does not exist.";
  const top = await run(repo, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return "That folder is not a git repository.";
  const head = await run(repo, ["rev-parse", "HEAD"]);
  return head.code === 0 ? null : "That repository has no commits yet.";
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
    .replace(/-$/, "") || "work";

/** With `from`, the copy starts at that branch and its own changes count as the run's changes. */
export async function openWorkspace(repo: string, runId: number, title: string, from?: string): Promise<Workspace> {
  const start = await git(repo, "rev-parse", "--verify", "--end-of-options", `${from?.trim() || "HEAD"}^{commit}`);
  const baseCommit = await git(repo, "merge-base", "HEAD", start);
  const baseBranch = await git(repo, "rev-parse", "--abbrev-ref", "HEAD");
  const stamp = Date.now().toString(36);
  const branch = `factory/${runId}-${slug(title)}-${stamp}`;
  mkdirSync(ROOT, { recursive: true, mode: 0o700 });
  const path = join(ROOT, `run-${runId}-${stamp}`);
  await git(repo, "worktree", "add", "-b", branch, path, start);
  mkdirSync(join(path, NOTES), { recursive: true });
  return { path, branch, baseBranch, baseCommit };
}

export function writeNote(path: string, name: string, content: string) {
  mkdirSync(join(path, NOTES), { recursive: true });
  writeFileSync(join(path, NOTES, name), content);
}

const MAX_NOTE = 400_000;
export function readNotes(path: string): Artifact[] {
  const dir = join(path, NOTES);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^[\w.-]+\.(md|svg|patch|log|json)$/.test(f.name))
    .map((f) => ({ name: f.name, content: readFileSync(join(dir, f.name), "utf8").slice(0, MAX_NOTE) }));
}

/** Everything that changed since the run started, committed or not. */
export async function diff(path: string, baseCommit: string): Promise<string> {
  await git(path, "add", "--all", "--intent-to-add", ...HIDE_NOTES);
  return git(path, "diff", "--no-ext-diff", "--no-textconv", baseCommit, ...HIDE_NOTES);
}

/** One line per change since the last tag, or the latest 200 when nothing was ever tagged. */
export async function changesSinceRelease(path: string): Promise<string> {
  const tag = await run(path, ["describe", "--tags", "--abbrev=0"]);
  const range = tag.code === 0 ? [`${tag.stdout.trim()}..HEAD`] : ["--max-count=200"];
  return git(path, "log", "--no-merges", "--format=- %s%n%w(0,2,2)%b", ...range);
}

export async function commitAll(path: string, message: string) {
  await git(path, "add", "--all", ...HIDE_NOTES);
  const staged = await run(path, ["diff", "--cached", "--quiet"]);
  if (staged.code === 0) return;
  await git(path, ...AUTHOR, "commit", "--no-verify", "-m", message);
}

/** Merges into the branch the run started from. Refuses instead of touching unsaved work. */
export async function mergeInto(repo: string, w: Pick<Workspace, "branch" | "baseBranch">, title: string) {
  const current = await git(repo, "rev-parse", "--abbrev-ref", "HEAD");
  if (current !== w.baseBranch) {
    throw new Error(`Your folder is on ${current}. Switch to ${w.baseBranch}, then merge again.`);
  }
  if (await git(repo, "status", "--porcelain", "--untracked-files=no")) {
    throw new Error("Your folder has changes that are not committed. Commit or stash them, then merge again.");
  }
  const r = await run(repo, [...AUTHOR, "merge", "--no-ff", "--no-verify", "-m", title, w.branch]);
  if (r.code !== 0) {
    await run(repo, ["merge", "--abort"]);
    throw new Error(`The branch ${w.branch} conflicts with ${w.baseBranch}. Merge it by hand.`);
  }
}

/** Pushes only this run's branch, then opens a pull request with the GitHub CLI the lead is signed in to. */
export async function openPull(path: string, w: Pick<Workspace, "branch" | "baseBranch">, title: string, body: string) {
  await git(path, "push", "--no-verify", "--set-upstream", "origin", `${w.branch}:refs/heads/${w.branch}`);
  const args = ["pr", "create", "--base", w.baseBranch, "--head", w.branch, "--title", title, "--body-file", "-"];
  const r = await exec("gh", args, { cwd: path, input: body, timeoutMs: 60_000 });
  if (r.problem === "missing") throw new Error("The branch is on GitHub, but the GitHub CLI is not installed.");
  const url = /https:\/\/\S+\/pull\/\d+/.exec(r.stdout)?.[0];
  if (r.code !== 0 || !url)
    throw new Error(`The branch is on GitHub, but the pull request was not opened. ${r.stderr.trim()}`);
  return url;
}

/** Removes the working copy. The branch and its commits stay in the repository. */
export async function closeWorkspace(repo: string, path: string) {
  if (!path.startsWith(join(ROOT, "run-"))) throw new Error("That folder does not belong to the factory.");
  if (existsSync(path)) await git(repo, "worktree", "remove", "--force", path);
}
