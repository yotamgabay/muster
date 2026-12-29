/**
 * Measures what Troop costs the battery: CPU and context switches of the server, its worker and a headless browser tab,
 * in four cases. Linux only (reads /proc). Run `npm run build` first.
 * Usage: node scripts/measure-battery.mjs [--seconds 60] [--audio file.wav] [--data dir]
 * Prints one Markdown table row per case. A case that cannot run prints `skipped: <reason>`, never zeros.
 * --audio is the speech file for the transcribing case. --data keeps an existing data folder; without it, a new
 * temp folder with sample data is used and removed at the end.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { powerSample, treePids } from "../desktop/measure.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NO_CHROME = "no Chrome found (set CHROME, or put chromium or google-chrome on PATH)";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Puts each pid of the rows into one group: "tab" for the browser's tree, "worker" for a server process whose command
 * line contains "worker", "server" for the rest of the server's tree. Other pids are in no group.
 * cmdlines is a Map from pid to the command line.
 */
export function splitProcesses(rows, serverPid, browserPid, cmdlines) {
  const tab = new Set(treePids(rows, browserPid));
  const server = new Set(treePids(rows, serverPid));
  const groups = { server: [], worker: [], tab: [] };
  for (const { pid } of rows) {
    if (tab.has(pid)) groups.tab.push(pid);
    else if (server.has(pid)) groups[/worker/.test(cmdlines.get(pid) ?? "") ? "worker" : "server"].push(pid);
  }
  return groups;
}

/**
 * Watches for the transcription's worker. Give it the worker pids that ran before the upload; then call it with the
 * current ones. ended() is true once a new worker has been seen and none is left.
 */
export function watchWorkers(before) {
  const old = new Set(before);
  let seen = false;
  return {
    ended(pids) {
      const running = pids.some((pid) => !old.has(pid));
      seen ||= running;
      return seen && !running;
    },
  };
}

/** One value as a table cell: CPU and switches to one decimal, or `skipped: reason`. */
function cell(value) {
  if (!value) return "skipped: not measured";
  if (value.skipped) return `skipped: ${String(value.skipped).replace(/\|/g, "/")}`;
  return `${value.cpuPercent.toFixed(1)} % CPU, ${value.switchesPerSecond.toFixed(1)} switches/s`;
}

/**
 * One Markdown table row for a case. result is { server, worker, tab } with cpuPercent and switchesPerSecond,
 * or { skipped: reason } when the whole case could not run.
 */
export function tableRow(name, result) {
  const cells = ["server", "worker", "tab"].map((part) =>
    cell(result.skipped ? { skipped: result.skipped } : result[part]),
  );
  return `| ${name} | ${cells.join(" | ")} |`;
}

function parseArgs(argv) {
  const args = { seconds: 60, audio: null, data: null };
  for (let i = 0; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`${argv[i]} needs a value`);
    if (argv[i] === "--seconds") args.seconds = Number(value);
    else if (argv[i] === "--audio") args.audio = value;
    else if (argv[i] === "--data") args.data = value;
    else throw new Error(`unknown option ${argv[i]}`);
  }
  if (!(args.seconds > 0)) throw new Error("--seconds must be a positive number");
  if (args.audio && !existsSync(args.audio)) throw new Error(`--audio file not found: ${args.audio}`);
  return args;
}

function readCmdline(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ");
  } catch {
    return "";
  }
}

function workerPids(serverPid) {
  const rows = powerSample([serverPid]);
  const cmdlines = new Map(rows.map((row) => [row.pid, readCmdline(row.pid)]));
  return splitProcesses(rows, serverPid, null, cmdlines).worker;
}

/**
 * Samples the server tree and the browser tree every second until `seconds` pass or stop() is true, and sums CPU and
 * switches per group. Summing per pid counts a process that starts during the case (the worker) from its start.
 */
async function measureCase({ serverPid, browserPid, seconds, stop = () => false }) {
  const totals = { server: { cpu: 0, switches: 0 }, worker: { cpu: 0, switches: 0 }, tab: { cpu: 0, switches: 0 } };
  const types = new Map();
  let last = new Map();

  const observe = (count) => {
    const rows = powerSample([serverPid, browserPid].filter(Boolean));
    const byPid = new Map(rows.map((row) => [row.pid, row]));
    const cmdlines = new Map(rows.map((row) => [row.pid, readCmdline(row.pid)]));
    const groups = splitProcesses(rows, serverPid, browserPid, cmdlines);
    if (count) {
      for (const [group, pids] of Object.entries(groups)) {
        for (const pid of pids) {
          const was = last.get(pid);
          const cpu = Math.max(0, byPid.get(pid).cpuSeconds - (was?.cpuSeconds ?? 0));
          const switches = Math.max(0, byPid.get(pid).switches - (was?.switches ?? 0));
          totals[group].cpu += cpu;
          totals[group].switches += switches;
          if (group === "tab") {
            const type = /--type=(\S+)/.exec(cmdlines.get(pid))?.[1] ?? "browser";
            const sum = types.get(type) ?? { cpu: 0, switches: 0 };
            sum.cpu += cpu;
            sum.switches += switches;
            types.set(type, sum);
          }
        }
      }
    }
    last = byPid;
  };

  observe(false);
  const started = performance.now();
  for (;;) {
    const left = seconds * 1000 - (performance.now() - started);
    if (left <= 0) break;
    await sleep(Math.min(1000, left));
    observe(true);
    if (stop()) break;
  }
  const elapsed = (performance.now() - started) / 1000;
  const part = (sum) => ({ cpuPercent: (sum.cpu / elapsed) * 100, switchesPerSecond: sum.switches / elapsed });
  return {
    server: part(totals.server),
    worker: part(totals.worker),
    tab: part(totals.tab),
    types: Object.fromEntries([...types].map(([type, sum]) => [type, part(sum)])),
  };
}

/** Kills a process and all its descendants. The tree is read first, since children move when their parent dies. */
function killTree(pid) {
  for (const row of powerSample([pid])) {
    try {
      process.kill(row.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const name of ["chromium", "chromium-browser", "google-chrome"]) {
    for (const dir of (process.env.PATH ?? "").split(":")) {
      if (dir && existsSync(join(dir, name))) return join(dir, name);
    }
  }
  return null;
}

function freePort() {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

function startServer(port, dataDir) {
  return spawn(
    process.execPath,
    [
      "--use-system-ca",
      "--max-old-space-size=256",
      "--max-semi-space-size=2",
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      String(port),
    ],
    { cwd: root, env: { ...process.env, MUSTER_DATA_DIR: dataDir }, stdio: "ignore" },
  );
}

async function waitForServer(port) {
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    try {
      await fetch(`http://127.0.0.1:${port}/`).then((response) => response.body?.cancel());
      return;
    } catch {
      await sleep(500);
    }
  }
  throw new Error("the server did not start within 120 s");
}

/** A tiny DevTools client over Node's built-in WebSocket. send() resolves with the result of the command. */
function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  let nextId = 0;
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.error) waiting.reject(new Error(message.error.message));
    else waiting.resolve(message.result);
  });
  const ready = new Promise((done, fail) => {
    socket.addEventListener("open", () => done());
    socket.addEventListener("error", () => fail(new Error("DevTools connection failed")));
  });
  return {
    ready,
    send(method, params = {}, sessionId) {
      const id = ++nextId;
      socket.send(JSON.stringify({ id, method, params, sessionId }));
      return new Promise((resolveResult, rejectResult) =>
        pending.set(id, { resolve: resolveResult, reject: rejectResult }),
      );
    },
    close: () => socket.close(),
  };
}

/** Starts Chrome with a fake camera and microphone, and opens one tab. */
async function openTab(chrome, profile) {
  const child = spawn(
    chrome,
    [
      "--headless=new",
      ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const devtoolsPort = await new Promise((done, fail) => {
    let text = "";
    const timer = setTimeout(() => fail(new Error("Chrome did not open DevTools")), 30_000);
    child.once("exit", () => fail(new Error("Chrome exited")));
    child.stderr.on("data", (chunk) => {
      text += chunk;
      const found = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(text);
      if (found) {
        clearTimeout(timer);
        done(Number(found[1]));
      }
    });
  });
  const { webSocketDebuggerUrl } = await fetch(`http://127.0.0.1:${devtoolsPort}/json/version`).then((r) => r.json());
  const cdp = connect(webSocketDebuggerUrl);
  await cdp.ready;
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  await send("Page.enable");
  await send("Page.setInterceptFileChooserDialog", { enabled: true });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return {
    child,
    send,
    evaluate,
    close() {
      killTree(child.pid);
      cdp.close();
    },
  };
}

/** Clicks the first enabled button with this exact text. Returns false until there is one. */
function clickButton(tab, label) {
  return tab.evaluate(`(() => {
    const button = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === ${JSON.stringify(label)} && !el.disabled);
    if (!button) return false;
    button.click();
    return true;
  })()`);
}

async function waitFor(check, timeoutMs, what) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await check()) return;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Runs one case. A case that cannot run becomes { skipped: reason }, so no zeros are printed. */
async function attempt(name, run) {
  try {
    return [name, await run()];
  } catch (error) {
    return [name, { skipped: error.message }];
  }
}

function formatTypes(types) {
  return Object.entries(types)
    .map(([type, value]) => `${type} ${cell(value)}`)
    .join("; ");
}

async function main() {
  if (process.platform !== "linux") throw new Error("this script needs Linux (it reads /proc)");
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(join(root, ".next"))) throw new Error("run npm run build first");

  const dataDir = args.data ?? mkdtempSync(join(tmpdir(), "troop-battery-data-"));
  const profile = mkdtempSync(join(tmpdir(), "troop-battery-profile-"));
  const names = ["Tab open, untouched for 1 minute", "Recording", "Transcribing"];
  let server = null;
  let tab = null;
  const cleanup = () => {
    tab?.close();
    if (server) killTree(server.pid);
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    if (!args.data) rmSync(dataDir, { recursive: true, force: true });
  };
  process.once("SIGINT", () => {
    cleanup();
    process.exit(130);
  });

  // Recording is only offered on the owner's own data, so the temp folder starts in that mode.
  if (!args.data) writeFileSync(join(dataDir, "mode"), "live");
  const results = [];
  try {
    const port = await freePort();
    server = startServer(port, dataDir);
    await waitForServer(port);
    const serverPid = server.pid;
    const appUrl = `http://127.0.0.1:${port}/`;

    await sleep(10_000);
    const idle = await measureCase({ serverPid, browserPid: null, seconds: args.seconds });
    results.push(["Idle (server, no tab)", { ...idle, tab: { skipped: "no tab open" } }]);

    const chrome = findChrome();
    if (!chrome) {
      for (const name of names) results.push([name, { skipped: NO_CHROME }]);
    } else {
      tab = await openTab(chrome, profile);
      const browserPid = tab.child.pid;
      const measure = (stop) => measureCase({ serverPid, browserPid, seconds: args.seconds, stop });
      const openApp = async (path = "") => {
        await tab.send("Page.navigate", { url: appUrl + path });
        await waitFor(
          async () => (await tab.evaluate("document.readyState")) === "complete",
          60_000,
          "the page to load",
        );
      };

      results.push(
        await attempt(names[0], async () => {
          await openApp();
          await sleep(60_000);
          return measure();
        }),
      );

      results.push(
        await attempt(names[1], async () => {
          await openApp("meetings");
          await waitFor(() => clickButton(tab, "New meeting"), 30_000, "the New meeting button");
          await waitFor(() => clickButton(tab, "Record"), 30_000, "an enabled Record button");
          await sleep(10_000);
          return measure();
        }),
      );

      results.push(
        await attempt(names[2], async () => {
          if (!args.audio) throw new Error("no --audio file given");
          await openApp("meetings");
          await waitFor(() => clickButton(tab, "New meeting"), 30_000, "the New meeting button");
          await waitFor(() => clickButton(tab, "Choose a file"), 30_000, "the Choose a file button");
          const { root: document } = await tab.send("DOM.getDocument", { depth: 0 });
          const { nodeId } = await tab.send("DOM.querySelector", { nodeId: document.nodeId, selector: "#file" });
          const watch = watchWorkers(workerPids(serverPid));
          await tab.send("DOM.setFileInputFiles", { nodeId, files: [resolve(args.audio)] });
          // The transcript is done when the worker that the upload started is gone.
          const stop = () => watch.ended(workerPids(serverPid));
          for (let second = 0; second < 10; second++) {
            await sleep(1000);
            if (stop()) throw new Error("the transcription ended within 10 s; give a longer --audio file");
          }
          return measureCase({ serverPid, browserPid, seconds: args.seconds, stop });
        }),
      );
    }

    console.log("| Case | Server | Worker | Tab |");
    console.log("| --- | --- | --- | --- |");
    for (const [name, result] of results) console.log(tableRow(name, result));
    for (const [name, result] of results) {
      if (result.types && Object.keys(result.types).length > 0) {
        console.log(`\n${name}, browser processes: ${formatTypes(result.types)}`);
      }
    }
  } finally {
    cleanup();
  }
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
