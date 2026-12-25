/** Checks that Muster runs itself. Agents only see the result. */
import { exec } from "./exec";
import { tour } from "./tour";
import type { FactorySettings } from "./types";
import { changesSinceRelease, writeNote } from "./workspace";

export interface CheckResult {
  ok: boolean;
  note: string;
}

const MINUTES = 60_000;

/** Checks run code that an agent wrote, so tokens and passwords in the environment are left out. */
function plainEnv(): NodeJS.ProcessEnv {
  const secret = /TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE|AUTH/i;
  const kept = Object.entries(process.env).filter(([k]) => !secret.test(k) && !k.startsWith("CLAUDE"));
  // Muster may itself run in production mode, where npm would skip the tools that checks need.
  return { ...Object.fromEntries(kept), NODE_ENV: undefined, CI: "1" } as unknown as NodeJS.ProcessEnv;
}

const tail = (s: string, lines: number) => s.trimEnd().split("\n").slice(-lines).join("\n");

async function command(cwd: string, line: string, signal: AbortSignal) {
  // The lead typed this command in Settings, so a shell is fine here.
  const r = await exec("/bin/sh", ["-c", line], { cwd, timeoutMs: 15 * MINUTES, signal, env: plainEnv() });
  const log = `$ ${line}\n${r.stdout}\n${r.stderr}${r.problem === "timeout" ? "\nCut off after 15 minutes." : ""}`;
  return { ok: r.code === 0 && !r.problem, log };
}

const SECRETS: [string, RegExp][] = [
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["an AWS key", /\bAKIA[0-9A-Z]{16}\b/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ["an Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["an Atlassian token", /\bATATT3[A-Za-z0-9_\-=]{40,}/],
];
/** Looks only at added lines, so an old secret does not block unrelated work. */
export function findSecrets(patch: string): string[] {
  const added = patch
    .split("\n")
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    .join("\n");
  return SECRETS.filter(([, pattern]) => pattern.test(added)).map(([name]) => name);
}

export interface CheckContext {
  path: string;
  settings: FactorySettings;
  patch: string;
  /** False until the setup command has succeeded in this working copy. */
  isSetUp: boolean;
  signal: AbortSignal;
}

export async function runCheck(name: string, c: CheckContext): Promise<CheckResult & { isSetUp: boolean }> {
  if (name === "secrets") {
    const found = findSecrets(c.patch);
    const note = found.length ? `The change seems to contain ${found.join(" and ")}.` : "No secrets in the change.";
    writeNote(c.path, "checks.log", note);
    return { ok: !found.length, note, isSetUp: c.isSetUp };
  }
  if (name === "changed") {
    const ok = c.patch.trim() !== "";
    return { ok, note: ok ? "Files were changed." : "No file was changed.", isSetUp: c.isSetUp };
  }
  if (name === "tour") {
    const seen = await tour(c.settings.appUrl, c.signal);
    if (seen) writeNote(c.path, "tour.md", seen);
    const note = seen
      ? `Walked through ${c.settings.appUrl}.`
      : `No app answered at ${c.settings.appUrl || "an address"}.`;
    return { ok: seen !== null, note, isSetUp: c.isSetUp };
  }
  if (name === "history") {
    const changes = await changesSinceRelease(c.path);
    writeNote(c.path, "history.md", changes);
    const ok = changes !== "";
    return { ok, note: ok ? "Collected the changes since the last release." : "Nothing is new.", isSetUp: c.isSetUp };
  }
  const line = { tests: c.settings.checkCommand, audit: c.settings.auditCommand }[name];
  if (line === undefined) throw new Error(`There is no check called "${name}".`);
  if (!line.trim()) return { ok: true, note: "Skipped: no command is set for this check.", isSetUp: c.isSetUp };

  if (!c.isSetUp && c.settings.setupCommand.trim()) {
    const setup = await command(c.path, c.settings.setupCommand, c.signal);
    if (!setup.ok) {
      writeNote(c.path, "checks.log", setup.log);
      throw new Error(`The setup command failed.\n${tail(setup.log, 12)}`);
    }
  }
  // What it cannot fix shows up in the check itself, so its own result does not matter.
  if (name === "tests" && c.settings.fixCommand.trim()) await command(c.path, c.settings.fixCommand, c.signal);
  const { ok, log } = await command(c.path, line, c.signal);
  writeNote(c.path, "checks.log", tail(log, 400));
  return { ok, note: `${line} ${ok ? "passed" : "failed"}.`, isSetUp: true };
}
