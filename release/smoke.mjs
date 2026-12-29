/**
 * Checks a packaged Troop before it is published:
 *
 *   node release/smoke.mjs <program> <build>
 *
 * Starts it hidden on an empty folder, waits for it to answer as `build`, quits it, and waits for the port to be free.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { healthy, portBusy } from "./launcher.mjs";

const PORT = 4747;
const program = process.argv[2] && resolve(process.argv[2]);
const build = Number(process.argv[3]);
if (!program || !Number.isInteger(build)) throw new Error("Use: node release/smoke.mjs <program> <build>");
if (await portBusy(PORT)) throw new Error(`Port ${PORT} is already in use.`);

const root = mkdtempSync(join(tmpdir(), "troop-smoke-"));
const env = { ...process.env, TROOP_ROOT: root };
const app = spawn(program, ["--hidden"], { env, stdio: "inherit" });
app.on("error", (error) => console.error(error.message));
const quit = () => spawnSync(program, ["--quit"], { env, stdio: "inherit", timeout: 30_000 });

async function freed(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!(await portBusy(PORT))) return true;
    await new Promise((wait) => setTimeout(wait, 500));
  }
  return false;
}

let passed = false;
try {
  if (!(await healthy(PORT, build, 180_000))) throw new Error(`The app did not answer as build ${build}.`);
  quit();
  if (!(await freed(20_000))) throw new Error("The app did not stop its server on --quit.");
  passed = true;
  console.log(`The app answered as build ${build} and quit.`);
} catch (error) {
  console.error(error.message);
} finally {
  if (!passed) {
    quit();
    if (process.platform === "win32" && app.pid) spawnSync("taskkill", ["/T", "/F", "/PID", String(app.pid)]);
    else app.kill("SIGKILL");
  }
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch (error) {
    console.error(`Could not remove ${root}: ${error.message}`);
  }
}
process.exit(passed ? 0 : 1);
