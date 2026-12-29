/**
 * Whether this computer runs on its battery. Read here, not in the browser, because the browser cannot always tell.
 * Unknown, an error or no battery all mean "on mains".
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SYSFS = "/sys/class/power_supply";
const LINUX_TTL = 10_000;
const OTHER_TTL = 30_000;

/** Linux: a battery that is not a mouse or a headset (their scope is Device), and that is discharging. */
export function fromSysfs(root: string): boolean {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return false;
  }
  const read = (name: string, file: string) => {
    try {
      return readFileSync(join(root, name, file), "utf8").trim();
    } catch {
      return "";
    }
  };
  return names.some(
    (name) =>
      read(name, "type") === "Battery" && read(name, "scope") !== "Device" && read(name, "status") === "Discharging",
  );
}

/** macOS: `pmset -g batt` names the source it draws from. */
export function fromPmset(text: string): boolean {
  return text.includes("'Battery Power'");
}

/** Windows: one line per battery, with Win32_Battery.BatteryStatus 1 (other), 4 (low) or 5 (critical). */
export function fromWindows(text: string): boolean {
  return text.split(/\r?\n/).some((line) => [1, 4, 5].includes(Number(line.trim())));
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((done) => {
    execFile(command, args, { timeout: 10_000 }, (error, stdout) => done(error ? "" : stdout));
  });
}

async function look(): Promise<boolean> {
  if (process.platform === "linux") return fromSysfs(SYSFS);
  if (process.platform === "darwin") return fromPmset(await run("pmset", ["-g", "batt"]));
  if (process.platform === "win32") {
    const text = await run("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_Battery).BatteryStatus"]);
    return fromWindows(text);
  }
  return false;
}

let known = false;
let checkedAt = 0;
let busy = false;

/**
 * The last answer, at once. It is looked up again every 10 s on Linux and 30 s elsewhere, in the background, so a
 * request never waits for a process to start.
 */
export function onBattery(): boolean {
  const ttl = process.platform === "linux" ? LINUX_TTL : OTHER_TTL;
  if (!busy && Date.now() - checkedAt >= ttl) {
    busy = true;
    checkedAt = Date.now();
    look()
      .then((on) => {
        known = on;
      })
      .catch(() => {
        known = false;
      })
      .finally(() => {
        busy = false;
      });
  }
  return known;
}
