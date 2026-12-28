/**
 * Measures the memory of the Troop desktop app's process tree, to compare with the browser setup.
 * Usage: node desktop/measure.mjs <pid of the desktop program>
 * Prints the memory of that process and all its children, in MB. Linux uses Pss (shared pages split
 * between their users); Windows uses private memory. Processes that cannot be read are skipped.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Bytes of the root process and all its descendants. Rows are { pid, ppid, bytes }; 0 when the root is not listed.
 * Safe on cycles: each process is counted once.
 */
export function treeTotal(rows, rootPid) {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const children = new Map();
  for (const row of rows) {
    if (!children.has(row.ppid)) children.set(row.ppid, []);
    children.get(row.ppid).push(row.pid);
  }
  if (!byPid.has(rootPid)) return 0;
  const seen = new Set();
  const queue = [rootPid];
  let total = 0;
  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    total += byPid.get(pid)?.bytes ?? 0;
    queue.push(...(children.get(pid) ?? []));
  }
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

function main() {
  const pid = Number(process.argv[2]);
  if (!Number.isInteger(pid)) {
    console.error("Usage: node desktop/measure.mjs <pid>");
    process.exit(2);
  }
  const rows = process.platform === "win32" ? windowsRows() : linuxRows();
  console.log(`${(treeTotal(rows, pid) / 1024 / 1024).toFixed(1)} MB`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
