/**
 * Starts the installed Troop version, switches to a new one when the running version asks for it (exit 75),
 * and goes back to the previous version when a new one does not start. Plain JavaScript without dependencies,
 * so it works before any version is trusted. Copied to muster/launcher.mjs by release/pack.mjs.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The exit code by which a running version asks the launcher to start the version named in current.json. */
export const SWITCH = 75;
const PROXY_VARS = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"];

/** Version folders are named by build number, padded to six digits. */
export const folderOf = (build) => String(build).padStart(6, "0");
const versionDir = (root, build) => join(root, "versions", folderOf(build));

export function readState(root) {
  return JSON.parse(readFileSync(join(root, "current.json"), "utf8"));
}
export function writeState(root, state) {
  const file = join(root, "current.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** True when the version on this port says it is `build` and its start page answers, within `ms`. */
export async function healthy(port, build, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await answers(`http://127.0.0.1:${port}`, build)) return true;
    await new Promise((wait) => setTimeout(wait, 500));
  }
  return false;
}
async function answers(base, build) {
  try {
    const version = await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(2000) });
    if (!version.ok || (await version.json()).build !== build) return false;
    const page = await fetch(`${base}/`, { signal: AbortSignal.timeout(5000) });
    await page.body?.cancel();
    return page.status < 500;
  } catch {
    return false;
  }
}

/** True when another program already holds 127.0.0.1 on this port. Any other error counts as free, as before. */
export function portBusy(port) {
  return new Promise((done) => {
    const probe = createServer();
    probe.once("error", (error) => done(error.code === "EADDRINUSE"));
    probe.listen(port, "127.0.0.1", () => probe.close(() => done(false)));
  });
}

/** Tells the lead why Troop did not start, and how to fix it. Exit 1 keeps the start window open. */
function reportBusy(port) {
  console.error(
    `Port ${port} is already in use. Troop may already be running: open http://localhost:${port}. Otherwise close the program that uses the port and start Troop again.`,
  );
  return 1;
}

const defaultNode = (dir) => join(dir, process.platform === "win32" ? "node.exe" : "node");

/** The Node binary travels with each version, so the one that runs the server is the one it was tested with. */
function start(root, build, port, nodeFor) {
  const dir = versionDir(root, build);
  const env = {
    ...process.env,
    MUSTER_ROOT: root,
    // Server.js changes into its own folder, so the data folder must be given as an absolute path.
    MUSTER_DATA_DIR: join(root, "data"),
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
  };
  // Companies often reach the internet through a proxy; Node only looks at it when told to, and never for this machine.
  if (PROXY_VARS.some((k) => process.env[k])) {
    env.NODE_USE_ENV_PROXY = "1";
    // Node reads the lowercase name first, so both names carry the same list.
    const noProxy = [process.env.no_proxy ?? process.env.NO_PROXY, "127.0.0.1,localhost"].filter(Boolean).join(",");
    env.NO_PROXY = noProxy;
    env.no_proxy = noProxy;
  }
  const args = ["--use-system-ca", "--max-old-space-size=256", "--max-semi-space-size=2", "server.js"];
  return spawn(nodeFor(dir), args, { cwd: dir, env, stdio: "inherit" });
}

function waitExit(child) {
  return new Promise((done) => {
    child.once("error", () => done({ code: 1, signal: null }));
    child.once("exit", (code, signal) => done({ code, signal }));
  });
}

/**
 * Leaves a short log for the lead when a new version is dropped: why it was given up on, and the exit code when it
 * ended. Errors are ignored, because the log only adds the reason to the notice.
 */
function recordFailure(root, build, why, code) {
  try {
    const log = { build, at: new Date().toISOString(), why, ...(typeof code === "number" && { code }) };
    writeFileSync(join(root, "update-failed.json"), `${JSON.stringify(log, null, 2)}\n`);
  } catch {
    // The notice then gives no reason.
  }
}

/** Removes every version folder except the current one and the previous one. Errors are ignored. */
function prune(root, keep) {
  for (const name of readdirSync(join(root, "versions"))) {
    if (keep.includes(name)) continue;
    try {
      rmSync(join(root, "versions", name), { recursive: true, force: true });
    } catch {
      // Still in use or locked; it is tried again after the next switch.
    }
  }
}

/** The child that is running now, so that Ctrl+C and kill signals reach it. */
let running = null;
/** Set when Troop is asked to stop, so a version that was still starting is not judged as failed. */
let stopping = false;

/** Passes a stop from Ctrl+C or a service manager to the running version. */
export function stop(signal) {
  stopping = true;
  running?.kill(signal);
}

/** Asks the child to end, and kills it if it has not ended in 5 s: Next waits for open requests on SIGTERM. */
async function stopChild(child, ended) {
  const force = setTimeout(() => child.kill("SIGKILL"), 5000);
  child.kill();
  await ended;
  clearTimeout(force);
}

/**
 * Runs Troop from `root` (the muster folder) and resolves with the exit code of the version that ends.
 * With `pending` in current.json, the new version must answer as `build` within `timeoutMs`, or it is dropped.
 */
export async function run({ root, port = 4747, nodeFor = defaultNode, timeoutMs = 60000 }) {
  stopping = false;
  for (;;) {
    const state = readState(root);
    const build = state.version;
    if (await portBusy(port)) return reportBusy(port);
    // Stopped while the port was checked: do not start a version that nobody will stop.
    if (stopping) return 0;
    running = start(root, build, port, nodeFor);
    const ended = waitExit(running);

    if (state.pending) {
      // Told apart: the version ended on its own, or it did not answer in time.
      const outcome = await Promise.race([
        healthy(port, build, timeoutMs).then((up) => (up ? "up" : "timeout")),
        ended.then(() => "exited"),
      ]);
      if (outcome !== "up") {
        if (stopping) {
          // Stopped while the new version was starting: it is not at fault, so it stays pending for the next start.
          await stopChild(running, ended);
          return 0;
        }
        const exit = outcome === "exited" ? await ended : null;
        await stopChild(running, ended);
        // Another program may have taken the port while this child started; its answer is not this version's.
        if (await portBusy(port)) return reportBusy(port);
        if (state.previous === undefined) return 1; // nothing to go back to; the file stays as it is
        recordFailure(root, build, outcome === "exited" ? "exited" : "timeout", exit?.code ?? undefined);
        writeState(root, { version: state.previous, failed: build });
        continue;
      }
      writeState(root, { version: build, ...(state.previous !== undefined && { previous: state.previous }) });
      prune(root, [folderOf(build), ...(state.previous !== undefined ? [folderOf(state.previous)] : [])]);
    }

    const { code, signal } = await ended;
    if (code === SWITCH) continue;
    // A stop from Ctrl+C or a service manager is not a failure.
    if (signal) return signal === "SIGINT" || signal === "SIGTERM" ? 0 : 1;
    return code ?? 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = dirname(fileURLToPath(import.meta.url));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(signal));
  run({ root }).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`Troop could not start: ${error.message}`);
      process.exit(1);
    },
  );
}
