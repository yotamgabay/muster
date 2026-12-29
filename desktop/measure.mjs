/**
 * Measures the memory of the Troop desktop app's process tree, to compare with the browser setup.
 * Usage: node desktop/measure.mjs <pid of the desktop program>
 * Prints the memory of that process and all its children, in MB. Linux uses Pss (shared pages split
 * between their users); Windows uses private memory. Processes that cannot be read are skipped.
 *
 * Power: node desktop/measure.mjs <pid...> --power [seconds=60]
 * Samples the CPU time and the context switches of the process trees (several pids are allowed, so a browser can be added)
 * before and after the given seconds, and prints "CPU x.x % of one core, y context switches/s".
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Clock ticks per second in /proc/<pid>/stat. Linux builds use 100 almost everywhere. */
const TICKS = 100;

/** The pids of the root process and all its descendants. Rows are { pid, ppid }; empty when the root is not listed. */
export function treePids(rows, rootPid) {
  const children = new Map();
  for (const row of rows) {
    if (!children.has(row.ppid)) children.set(row.ppid, []);
    children.get(row.ppid).push(row.pid);
  }
  if (!rows.some((row) => row.pid === rootPid)) return [];
  const seen = new Set();
  const queue = [rootPid];
  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return [...seen];
}

/**
 * Bytes of the root process and all its descendants. Rows are { pid, ppid, bytes }; 0 when the root is not listed.
 * Safe on cycles: each process is counted once.
 */
export function treeTotal(rows, rootPid) {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  return treePids(rows, rootPid).reduce((total, pid) => total + (byPid.get(pid)?.bytes ?? 0), 0);
}

/**
 * CPU seconds and context switches used between two samples, summed over the pids in both.
 * A pid missing from either sample is skipped. Rows are { pid, cpuSeconds, switches }.
 */
export function powerBetween(before, after, seconds) {
  const earlier = new Map(before.map((row) => [row.pid, row]));
  let cpuSeconds = 0;
  let switches = 0;
  for (const row of after) {
    const was = earlier.get(row.pid);
    if (!was) continue;
    cpuSeconds += row.cpuSeconds - was.cpuSeconds;
    switches += row.switches - was.switches;
  }
  return { cpuPercent: (cpuSeconds / seconds) * 100, switchesPerSecond: switches / seconds };
}

/** All context switches (voluntary and involuntary) listed in a /proc/<pid>/task/<tid>/status text. */
export function linuxSwitches(statusText) {
  let total = 0;
  for (const match of statusText.matchAll(/^(?:non)?voluntary_ctxt_switches:\s+(\d+)/gm)) total += Number(match[1]);
  return total;
}

function linuxRows() {
  const rows = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const ppid = Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${entry}/status`, "utf8"))?.[1]);
      const pss = /^Pss:\s+(\d+)\s+kB/m.exec(readFileSync(`/proc/${entry}/smaps_rollup`, "utf8"));
      if (pss) rows.push({ pid: Number(entry), ppid, bytes: Number(pss[1]) * 1024 });
    } catch {
      // The process ended, or its memory is not readable by this user: skip it.
    }
  }
  return rows;
}

function windowsRows() {
  const script =
    "Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, PrivatePageCount | ConvertTo-Json";
  const found = JSON.parse(execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }));
  return (Array.isArray(found) ? found : [found]).map((row) => ({
    pid: row.ProcessId,
    ppid: row.ParentProcessId,
    bytes: row.PrivatePageCount,
  }));
}

/** Every process with its parent, CPU seconds and context switches summed over its threads. */
function linuxPowerRows() {
  const rows = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      // The name in parentheses can hold spaces: the fields are counted from after its last ")".
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      // After the name: state is field 3, so utime (14) is index 11 and stime (15) is index 12.
      const cpuSeconds = (Number(fields[11]) + Number(fields[12])) / TICKS;
      const ppid = Number(fields[1]);
      let switches = 0;
      for (const task of readdirSync(`/proc/${entry}/task`)) {
        const status = readFileSync(`/proc/${entry}/task/${task}/status`, "utf8");
        switches += linuxSwitches(status);
      }
      rows.push({ pid: Number(entry), ppid, cpuSeconds, switches });
    } catch {
      // The process ended, or it is not readable by this user: skip it.
    }
  }
  return rows;
}

function windowsPowerRows() {
  const script =
    "$p = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, KernelModeTime, UserModeTime); " +
    "$t = @(Get-CimInstance Win32_PerfRawData_PerfProc_Thread | Select-Object IDProcess, ContextSwitchesPersec); " +
    "ConvertTo-Json -Compress -Depth 3 -InputObject @{ procs = $p; threads = $t }";
  const found = JSON.parse(
    execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }),
  );
  const switches = new Map();
  for (const t of found.threads ?? []) {
    switches.set(t.IDProcess, (switches.get(t.IDProcess) ?? 0) + Number(t.ContextSwitchesPersec));
  }
  // Times are in units of 100 ns.
  return (found.procs ?? []).map((row) => ({
    pid: row.ProcessId,
    ppid: row.ParentProcessId,
    cpuSeconds: (Number(row.KernelModeTime) + Number(row.UserModeTime)) / 1e7,
    switches: switches.get(row.ProcessId) ?? 0,
  }));
}

/** The power rows of the process trees of the given pids; each process is listed once. */
export function powerSample(pids) {
  const all = process.platform === "win32" ? windowsPowerRows() : linuxPowerRows();
  const want = new Set(pids.flatMap((pid) => treePids(all, pid)));
  return all.filter((row) => want.has(row.pid));
}

function main() {
  const args = process.argv.slice(2);
  const flag = args.indexOf("--power");
  if (flag !== -1) return power(args, flag);
  const pid = Number(args[0]);
  if (!Number.isInteger(pid)) {
    console.error("Usage: node desktop/measure.mjs <pid>   or   node desktop/measure.mjs <pid...> --power [seconds]");
    process.exit(2);
  }
  const rows = process.platform === "win32" ? windowsRows() : linuxRows();
  console.log(`${(treeTotal(rows, pid) / 1024 / 1024).toFixed(1)} MB`);
}

async function power(args, flag) {
  const seconds = /^\d+$/.test(args[flag + 1] ?? "") ? Number(args[flag + 1]) : 60;
  const pids = args.filter((a, i) => /^\d+$/.test(a) && i !== flag + 1 && i !== flag).map(Number);
  if (pids.length === 0 || seconds <= 0) {
    console.error("Usage: node desktop/measure.mjs <pid...> --power [seconds]");
    process.exit(2);
  }
  const before = powerSample(pids);
  const started = performance.now();
  await new Promise((done) => setTimeout(done, seconds * 1000));
  const elapsed = (performance.now() - started) / 1000;
  const after = powerSample(pids);
  const { cpuPercent, switchesPerSecond } = powerBetween(before, after, elapsed);
  console.log(`CPU ${cpuPercent.toFixed(1)} % of one core, ${switchesPerSecond.toFixed(1)} context switches/s`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
