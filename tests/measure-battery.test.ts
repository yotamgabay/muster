import { describe, expect, it } from "vitest";
import { powerBetween } from "../desktop/measure.mjs";
import { splitProcesses, tableRow, watchWorkers } from "../scripts/measure-battery.mjs";

describe("measure battery", () => {
  it("puts each pid of the server tree and the browser tree in exactly one group", () => {
    const rows = [
      { pid: 10, ppid: 1 },
      { pid: 11, ppid: 10 },
      { pid: 12, ppid: 10 },
      { pid: 20, ppid: 1 },
      { pid: 21, ppid: 20 },
      { pid: 22, ppid: 1 },
    ];
    const cmdlines = new Map([
      [10, "node next start"],
      [11, "node dist/worker/listen.js"],
      [12, "node helper"],
      [20, "chromium --headless=new"],
      [21, "chromium --type=renderer"],
      [22, "unrelated"],
    ]);

    const groups = splitProcesses(rows, 10, 20, cmdlines);

    expect(groups).toEqual({ server: [10, 12], worker: [11], tab: [20, 21] });
    const all = [...groups.server, ...groups.worker, ...groups.tab];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain(22);
  });

  it("formats CPU and switches to one decimal, and prints skipped with the reason", () => {
    const row = tableRow("Recording", {
      server: { cpuPercent: 1.26, switchesPerSecond: 3.04 },
      worker: { cpuPercent: 0.06, switchesPerSecond: 10 },
      tab: { cpuPercent: 12.34, switchesPerSecond: 50.06 },
    });
    expect(row).toBe(
      "| Recording | 1.3 % CPU, 3.0 switches/s | 0.1 % CPU, 10.0 switches/s | 12.3 % CPU, 50.1 switches/s |",
    );

    expect(tableRow("Transcribing", { skipped: "no --audio file given" })).toBe(
      "| Transcribing | skipped: no --audio file given | skipped: no --audio file given | skipped: no --audio file given |",
    );
  });

  it("loads without starting anything, since the main guard keeps the script idle when imported", () => {
    // This file loads in the test run. If the script ran on import, it would exit without the build.
    expect(typeof splitProcesses).toBe("function");
    expect(typeof tableRow).toBe("function");
  });

  it("ends the transcribing case when the worker started by the upload is gone", () => {
    const watch = watchWorkers([5]);
    expect(watch.ended([5])).toBe(false);
    expect(watch.ended([5, 9])).toBe(false);
    expect(watch.ended([5])).toBe(true);
  });

  it("keeps powerBetween as the desktop measure uses it", () => {
    const result = powerBetween(
      [{ pid: 1, cpuSeconds: 0, switches: 0 }],
      [{ pid: 1, cpuSeconds: 0.5, switches: 10 }],
      1,
    );
    expect(result).toEqual({ cpuPercent: 50, switchesPerSecond: 10 });
  });
});
