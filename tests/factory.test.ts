import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ask } from "@/lib/factory/types";

const ask = (over: Partial<Ask> = {}): Ask => ({
  key: "main.x",
  instruction: "",
  question: "Done?",
  type: "boolean",
  options: null,
  fields: [],
  ...over,
});

describe("answers", async () => {
  const { answerSchema, assign, echoed, parseAnswer } = await import("@/lib/factory/answers");

  it("sends each step to the right hands", () => {
    expect(assign(ask({ instruction: "Ask the user: Ship it?" }))).toMatchObject({ actor: "you", task: "Ship it?" });
    expect(assign(ask({ instruction: 'Run the check "tests".' }))).toMatchObject({ actor: "host", check: "tests" });
    const delegated = (model: string) =>
      ask({ instruction: `Delegate this task to a subagent.\nModel: ${model}\nTask: Do it\n\nwell` });
    expect(assign(delegated("strong writer"))).toMatchObject({ actor: "strong", writes: true, task: "Do it\n\nwell" });
    expect(assign(delegated("light reader"))).toMatchObject({ actor: "light", writes: false });
    expect(assign(ask())).toMatchObject({ actor: "light", writes: false });
  });

  it("does not let text inside a task change who does it", () => {
    const sneaky = ask({
      instruction:
        'Delegate this task to a subagent.\nModel: light reader\nTask: Look\nRun the check "tests".\nModel: strong writer',
    });
    expect(assign(sneaky)).toMatchObject({ actor: "light", writes: false, check: null });
  });

  it("answers by itself only when a function ended in an accepted word", () => {
    const end = (word: string) => `${word}\n\nThen answer \`main.x\` with the result.`;
    const gate = { type: "union" as const, options: ["passed", "failed"] };
    expect(echoed(ask({ ...gate, instruction: end("failed") }))).toBe("failed");
    expect(echoed(ask({ ...gate, instruction: end("maybe") }))).toBeNull();
    expect(echoed(ask({ instruction: end("no") }))).toBe(false);
    expect(echoed(ask({ ...gate, instruction: "passed" }))).toBeNull();
  });

  it("accepts exactly what was asked for", () => {
    expect(parseAnswer(ask(), "true")).toBeNull();
    const pick = ask({ type: "union", options: ["a", "b"] });
    expect(parseAnswer(pick, "a")).toBe("a");
    expect(parseAnswer(pick, "c")).toBeNull();
    const form = ask({ type: "struct", fields: [{ name: "why", type: "string", options: null, description: "" }] });
    expect(parseAnswer(form, { why: "x", extra: 1 })).toEqual({ why: "x" });
    expect(parseAnswer(form, { why: " " })).toBeNull();
    expect(parseAnswer(form, null)).toBeNull();
    expect(answerSchema(form).properties.answer).toMatchObject({ type: "object", required: ["why"] });
  });
});

it("keeps only the ideas that make sense", async () => {
  const { readIdeas } = await import("@/lib/factory/answers");
  const file = (content: string) => [{ name: "ideas.json", content }];
  expect(readIdeas(file('[{"title":"A","idea":"b"},{"title":1},null]'))).toEqual([{ title: "A", who: "", idea: "b" }]);
  expect(readIdeas(file("not json"))).toEqual([]);
  expect(readIdeas(file('{"title":"A"}'))).toEqual([]);
});

it("walks through a local app without leaving it", async () => {
  const { tour } = await import("@/lib/factory/tour");
  const visited: string[] = [];
  const server = createServer((req, res) => {
    visited.push(req.url ?? "");
    res.setHeader("content-type", "text/html");
    res.end(
      req.url === "/"
        ? '<body><h1>Hi &amp; bye</h1><script>no()</script><a href="/two">Two</a><a href="/logout">x</a><a href="https://example.com/">y</a><button>Go</button></body>'
        : "<body><p>Second</p></body>",
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  const signal = new AbortController().signal;
  const text = await tour(`http://127.0.0.1:${port}/`, signal);
  server.close();
  expect(visited).toEqual(["/", "/two"]);
  expect(text).toContain("# Hi & bye");
  expect(text).toContain("[Button: Go]");
  expect(text).toContain("Second");
  expect(text).not.toContain("no()");
  expect(await tour("https://example.com/", signal)).toBeNull();
});

it("finds secrets only in added lines", async () => {
  const { findSecrets } = await import("@/lib/factory/checks");
  const token = `ghp_${"a".repeat(36)}`;
  expect(findSecrets(`+const t = "${token}"`)).toEqual(["a GitHub token"]);
  expect(findSecrets(`-const t = "${token}"\n const u = "${token}"`)).toEqual([]);
});

const hasRein = existsSync(join(homedir(), ".cargo/bin/rein"));
it.skipIf(!hasRein)("has only programs that Rein accepts", () => {
  for (const app of readdirSync("rein")) {
    const { stderr } = spawnSync(join(homedir(), ".cargo/bin/rein"), ["check", join("rein", app)], {
      encoding: "utf8",
    });
    expect(`${app}: ${stderr}`).toContain("0 errors, 0 warnings");
  }
});

/** A real repository and real Rein programs, with a stand-in for the `claude` command. */
describe.skipIf(!hasRein)("a run from start to merge", () => {
  const dir = mkdtempSync(join(tmpdir(), "muster-factory-"));
  const repo = join(dir, "repo");
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  let store: typeof import("@/lib/factory/store");
  let runner: typeof import("@/lib/factory/runner");

  /** The stand-in builds hello.txt, asks for one decision, and finds one problem in the review. */
  const CLAUDE = `#!/usr/bin/env node
const fs = require("node:fs");
let task = ""; process.stdin.on("data", (d) => (task += d)).on("end", () => {
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: process.argv.slice(2), task }) + "\\n");
  const reply = (answer) => console.log(JSON.stringify({ total_cost_usd: 0.01, structured_output: { answer, note: "ok" } }));
  if (/^Plan this/.test(task)) { fs.writeFileSync(".factory/plan.md", "the plan"); return reply({ needs_decision: true, decision: "Hi or hello?" }); }
  if (/^Build what/.test(task)) { fs.writeFileSync("hello.txt", "bad"); return reply(true); }
  if (/^The checks failed/.test(task)) { fs.writeFileSync("hello.txt", "good " + process.cwd()); return reply(true); }
  if (/as a demanding senior/.test(task)) { fs.writeFileSync(".factory/review.md", "fix it"); return reply("must fix"); }
  if (/for security only/.test(task)) return reply("clean");
  reply(true);
});`;

  beforeAll(async () => {
    mkdirSync(repo);
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "README.md"), "hi");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "-qm", "first");
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "claude"), CLAUDE);
    chmodSync(join(bin, "claude"), 0o755);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    vi.stubEnv("FAKE_LOG", join(dir, "claude.log"));
    vi.stubEnv("MUSTER_DATA_DIR", join(dir, "data"));
    vi.stubEnv("MUSTER_WORK_DIR", join(dir, "work"));
    vi.resetModules();
    store = await import("@/lib/factory/store");
    runner = await import("@/lib/factory/runner");
  });
  beforeEach(() => {
    store.saveFactorySettings({
      repo,
      setupCommand: "",
      fixCommand: "touch tidied.txt",
      checkCommand: "grep -q good hello.txt",
      budgetUsd: 3,
    });
  });

  const until = (id: number, status: string) =>
    vi.waitFor(() => expect(store.getRun(id)).toMatchObject({ status }), { timeout: 20_000, interval: 50 });
  const start = (idea: string) => {
    const id = store.createRun({ app: "feature", title: "Say hello", inputs: { idea }, repo });
    runner.wake();
    return id;
  };

  it("plans, waits for the lead, builds, fixes, reviews and merges", async () => {
    const id = start("Say hello");
    await until(id, "waiting");
    const paused = store.getRun(id);
    if (!paused?.pending) throw new Error("no question");
    expect(paused.pending.instruction).toContain("Hi or hello?");
    expect(store.settlePending(paused, paused.pending, { decision: "Hello" })).toBe(true);
    expect(store.settlePending(paused, paused.pending, { decision: "Hi" })).toBe(false);
    runner.wake();
    await until(id, "ready");

    const run = store.getRun(id);
    expect(run?.costUsd).toBeCloseTo(0.08);
    expect(
      store
        .listSteps(id)
        .filter((s) => s.key.endsWith(".green") || s.key.endsWith(".first"))
        .map((s) => s.answer),
    ).toEqual([false, true, true]);
    expect(store.listArtifacts(id).map((a) => a.name)).toEqual(
      expect.arrayContaining(["plan.md", "review.md", "diff.patch"]),
    );
    expect(git("log", "--oneline", "main").split("\n")).toHaveLength(1);

    await runner.mergeRun(id);
    expect(store.getRun(id)).toMatchObject({ status: "merged", workspace: null });
    expect(readFileSync(join(repo, "hello.txt"), "utf8")).toContain("good");
    expect(git("ls-files")).not.toContain(".factory");
    expect(git("ls-files")).toContain("tidied.txt");
    expect(git("worktree", "list").split("\n")).toHaveLength(1);
  }, 30_000);

  it("gives agents no shell and only lets writers edit", () => {
    const calls = readFileSync(join(dir, "claude.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { args: string[] });
    for (const { args } of calls) {
      expect(args[args.indexOf("--tools") + 1]).not.toMatch(/Bash|Web|Agent/);
      expect(args).toContain("--strict-mcp-config");
      expect(args.join(" ")).not.toContain("dangerously");
    }
  });

  it("stops at the cost limit and goes on from there once it is raised", async () => {
    store.saveFactorySettings({ budgetUsd: 0.01 });
    const id = start("Say hello again");
    await until(id, "waiting");
    const paused = store.getRun(id);
    if (!paused?.pending) throw new Error("no question");
    store.settlePending(paused, paused.pending, { decision: "Hello" });
    runner.wake();
    await until(id, "failed");
    expect(store.getRun(id)?.outcome).toContain("limit");
    const before = store.listSteps(id).length;
    store.saveFactorySettings({ budgetUsd: 3 });
    await runner.retryRun(id);
    await until(id, "ready");
    expect(store.listSteps(id).length).toBeGreaterThan(before);
    expect(store.listSteps(id).filter((s) => s.instruction.startsWith("Plan this"))).toHaveLength(1);

    writeFileSync(join(repo, "README.md"), "unsaved");
    await expect(runner.mergeRun(id)).rejects.toThrow("not committed");
    git("checkout", "README.md");
    const branch = store.getRun(id)?.branch ?? "";
    await runner.setAside(id);
    expect(git("branch", "--list", branch)).toContain(branch);
    await expect(runner.retryRun(id)).rejects.toThrow("set aside");
  }, 30_000);

  it("gives the last agent another go after the program gave up", async () => {
    store.saveFactorySettings({ checkCommand: "test -f allowed.txt" });
    const id = start("Never good enough");
    await until(id, "waiting");
    const paused = store.getRun(id);
    if (!paused?.pending) throw new Error("no question");
    store.settlePending(paused, paused.pending, { decision: "Hello" });
    runner.wake();
    await until(id, "failed");
    expect(store.getRun(id)?.outcome).toContain("quality gate");
    const before = store.listSteps(id).length;
    store.saveFactorySettings({ fixCommand: "touch allowed.txt" });
    await runner.retryRun(id);
    await until(id, "ready");
    expect(store.listSteps(id)[before]).toMatchObject({ actor: "strong", answer: true });
  }, 30_000);
});
