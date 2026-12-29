import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { linuxSwitches, powerBetween, treeTotal } from "../desktop/measure.mjs";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("desktop measure", () => {
  it("sums the root and its descendants, and ignores unrelated processes", () => {
    const rows = [
      { pid: 1, ppid: 0, bytes: 10 },
      { pid: 2, ppid: 1, bytes: 20 },
      { pid: 3, ppid: 2, bytes: 30 },
      { pid: 4, ppid: 9, bytes: 1000 },
    ];
    expect(treeTotal(rows, 1)).toBe(60);
  });

  it("returns 0 for no rows or a pid that is not listed", () => {
    expect(treeTotal([], 1)).toBe(0);
    expect(treeTotal([{ pid: 1, ppid: 0, bytes: 10 }], 42)).toBe(0);
  });

  it("ends on a cycle and counts each process once", () => {
    const rows = [
      { pid: 1, ppid: 2, bytes: 5 },
      { pid: 2, ppid: 1, bytes: 7 },
    ];
    expect(treeTotal(rows, 1)).toBe(12);
  });
});

describe("desktop power", () => {
  it("counts voluntary and involuntary context switches on Linux", () => {
    expect(linuxSwitches("voluntary_ctxt_switches:\t10\nnonvoluntary_ctxt_switches:\t3\n")).toBe(13);
    expect(linuxSwitches("Name:\tbash\nvoluntary_ctxt_switches:\t0\n")).toBe(0);
  });

  it("gives the CPU % of one core and the context switches a second", () => {
    const before = [
      { pid: 1, cpuSeconds: 10, switches: 100 },
      { pid: 2, cpuSeconds: 5, switches: 50 },
    ];
    const after = [
      { pid: 1, cpuSeconds: 11, switches: 160 },
      { pid: 2, cpuSeconds: 5.5, switches: 70 },
    ];
    const { cpuPercent, switchesPerSecond } = powerBetween(before, after, 60);
    expect(cpuPercent).toBeCloseTo(1.5 * (100 / 60), 6);
    expect(switchesPerSecond).toBeCloseTo(80 / 60, 6);
  });

  it("skips a process that is missing from either sample", () => {
    const before = [
      { pid: 1, cpuSeconds: 0, switches: 0 },
      { pid: 2, cpuSeconds: 0, switches: 0 },
    ];
    const after = [
      { pid: 1, cpuSeconds: 2, switches: 20 },
      { pid: 3, cpuSeconds: 100, switches: 1000 },
    ];
    const { cpuPercent, switchesPerSecond } = powerBetween(before, after, 10);
    expect(cpuPercent).toBeCloseTo(20, 6);
    expect(switchesPerSecond).toBeCloseTo(2, 6);
  });
});

describe("desktop shell", () => {
  it("has a valid Tauri config that names Troop and a splash that exists", () => {
    const config = JSON.parse(read("desktop/src-tauri/tauri.conf.json"));
    expect(config.productName).toBe("Troop");
    expect(config.app.windows).toEqual([]);
    expect(existsSync(join(root, "desktop/src-tauri", config.build.frontendDist, "index.html"))).toBe(true);
  });

  it("keeps watching the server after showing Troop, and says when it stopped", () => {
    const main = read("desktop/src-tauri/src/main.rs");
    const follow = main.split("fn follow(")[1]?.split("\n/// ")[0] ?? "";
    expect(follow).not.toMatch(/TROOP_URL\);[^}]*return;/);
    expect(follow).toMatch(/navigate\(&app, SPLASH_URL\);\s*show_problem\(&app, STOPPED_OWN\);/);
    expect(follow).toContain("show_problem(&app, STOPPED);");
  });

  it("has no capabilities folder: the webview gets no IPC", () => {
    expect(existsSync(join(root, "desktop/src-tauri/capabilities"))).toBe(false);
  });

  it("starts the existing launcher, hides instead of quitting, and kills the tree on quit", () => {
    const main = read("desktop/src-tauri/src/main.rs");
    for (const text of ["launcher.mjs", "prevent_close", "set_enable_media_stream", "--hidden", "taskkill"]) {
      expect(main).toContain(text);
    }
    expect(main).not.toContain("0.0.0.0");
  });

  it("sets the Start with computer tick from the real setting after a click", () => {
    const main = read("desktop/src-tauri/src/main.rs");
    const toggle = main.split("fn toggle_autostart(")[1] ?? "";
    expect(toggle).toMatch(/set_checked\(autostart\.is_enabled\(\)\.unwrap_or\(false\)\)/);
  });

  it("hides the window on Quit and waits for the server off the event loop", () => {
    const main = read("desktop/src-tauri/src/main.rs");
    const quit = main.split("fn quit(")[1]?.split("\n}\n")[0] ?? "";
    expect(quit).toMatch(/\.hide\(\)[\s\S]*thread::spawn[\s\S]*shut_down[\s\S]*\.exit\(0\)/);
    expect(main).toMatch(/"quit" => quit\(app\)/);
    // A local named `quit` in the tray setup would shadow the function and not compile.
    expect(main).not.toMatch(/let quit\b\s*=/);
    expect(main).toMatch(/--quit"\) \{\s*quit\(app\);/);
  });
});

describe("desktop release job", () => {
  const workflow = read(".github/workflows/release.yml");

  it("builds both single downloads and smokes each before publish, which nothing bypasses", () => {
    const [build, publish] = workflow.split("\n  publish:");
    expect(build).toContain("build --config tauri.bundle.conf.json");
    expect(build).toContain("node release/smoke.mjs release-out/Troop-linux-x64.AppImage");
    expect(build).toContain('node release/smoke.mjs "$env:LOCALAPPDATA\\Troop\\Troop.exe"');
    expect(build?.indexOf("release/smoke.mjs")).toBeLessThan(build?.indexOf("upload-artifact") ?? 0);
    expect(publish).toContain("needs: build");
    expect(workflow).not.toContain("continue-on-error");
  });

  it("publishes each single download with its .sha256", () => {
    const publish = workflow.split("\n  publish:")[1] ?? "";
    for (const file of ["Troop-linux-x64.AppImage", "Troop-win-x64-setup.exe"]) {
      expect(publish).toContain(`out/${file} out/${file}.sha256`);
    }
  });

  it("bundles the release archive and sets it up in a per-user folder", () => {
    const config = JSON.parse(read("desktop/src-tauri/tauri.bundle.conf.json"));
    expect(config.mainBinaryName).toBe("Troop");
    expect(Object.values(config.bundle.resources)).toEqual(["muster.tar.gz", "build-number"]);
    const main = read("desktop/src-tauri/src/main.rs");
    expect(main).toContain('"TroopData"');
    expect(main).toContain('"setup.mjs"');
    expect(read("release/pack.mjs")).toContain('join(muster, "setup.mjs")');
  });

  it("keeps the generated icons and build output out of git", () => {
    const ignore = read(".gitignore");
    for (const folder of [
      "desktop/src-tauri/target",
      "desktop/src-tauri/icons",
      "desktop/src-tauri/gen",
      "desktop/src-tauri/payload",
    ]) {
      expect(ignore).toContain(folder);
    }
  });
});
