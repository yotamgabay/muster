import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromPmset, fromSysfs, fromWindows } from "@/lib/power";

let root: string;

/** A supply in the fake sysfs folder, with the files the kernel gives it. */
function supply(name: string, files: Record<string, string>) {
  mkdirSync(join(root, name), { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, name, file), `${text}\n`);
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "troop-power-"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("power", () => {
  it("on Linux, a discharging battery counts, but a discharging mouse does not", () => {
    supply("AC", { type: "Mains", online: "0" });
    supply("hidpp_battery_0", { type: "Battery", scope: "Device", status: "Discharging" });
    expect(fromSysfs(root)).toBe(false);

    supply("BAT0", { type: "Battery", status: "Discharging", capacity: "87" });
    expect(fromSysfs(root)).toBe(true);
  });

  it("on Linux, a charging battery and a missing folder both count as mains", () => {
    const charging = mkdtempSync(join(tmpdir(), "troop-power-"));
    mkdirSync(join(charging, "BAT0"));
    writeFileSync(join(charging, "BAT0", "type"), "Battery\n");
    writeFileSync(join(charging, "BAT0", "status"), "Charging\n");
    expect(fromSysfs(charging)).toBe(false);
    rmSync(charging, { recursive: true, force: true });

    expect(fromSysfs(join(root, "missing"))).toBe(false);
  });

  it("on macOS, the battery is the source when pmset says so", () => {
    const onBattery = [
      "Now drawing from 'Battery Power'",
      " -InternalBattery-0 (id=4653155)\t87%; discharging; 5:12 remaining present: true",
    ].join("\n");
    const onMains = [
      "Now drawing from 'AC Power'",
      " -InternalBattery-0 (id=4653155)\t100%; charged; 0:00 remaining present: true",
    ].join("\n");

    expect(fromPmset(onBattery)).toBe(true);
    expect(fromPmset(onMains)).toBe(false);
    expect(fromPmset("")).toBe(false);
  });

  it("on Windows, statuses 1, 4 and 5 are on battery", () => {
    expect(fromWindows("1\r\n")).toBe(true);
    expect(fromWindows("4")).toBe(true);
    expect(fromWindows("5\n")).toBe(true);
    expect(fromWindows("6\n")).toBe(false);
    expect(fromWindows("3")).toBe(false);
    expect(fromWindows("")).toBe(false);
  });
});
