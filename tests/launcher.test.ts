import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { folderOf, readState, run, stop, writeState } from "../release/launcher.mjs";

const scratch = mkdtempSync(join(tmpdir(), "muster-launcher-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Mode = "ok" | "crash" | "hang" | "wrong" | "switch";

/**
 * A stand-in for a version's server.js. "ok" answers as its build and stops after `life` ms; "crash" exits at once;
 * "hang" never listens; "wrong" answers as another build; "switch" asks the launcher for version `next` by exit 75.
 */
function fakeServer(build: number, mode: Mode, life = 4000, next = build + 1): string {
  return `
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const mode = ${JSON.stringify(mode)};
const build = ${build};
fs.appendFileSync(path.join(process.env.MUSTER_ROOT, "started.txt"), build + "\\n");
if (mode === "crash") process.exit(1);
if (mode === "hang") {
  // Like Next, which waits for open requests on SIGTERM: a stuck one ignores it.
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
}
else if (mode === "switch") {
  fs.writeFileSync(path.join(process.env.MUSTER_ROOT, "current.json"), JSON.stringify({ version: ${next}, previous: build, pending: true }));
  process.exit(75);
} else {
  http
    .createServer((req, res) => {
      if (req.url === "/api/version") res.end(JSON.stringify({ build: mode === "wrong" ? build + 1 : build, failed: null }));
      else res.end("<html>Muster</html>");
    })
    .listen(Number(process.env.PORT), process.env.HOSTNAME);
  setTimeout(() => process.exit(0), ${life});
}
`;
}

/** A Muster folder with the given versions and the state that names the first one. */
function rootWith(versions: Array<[number, string]>, state: object): string {
  const root = mkdtempSync(join(scratch, "root-"));
  for (const [build, source] of versions) {
    const dir = join(root, "versions", folderOf(build));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "version.json"), JSON.stringify({ build }));
    writeFileSync(join(dir, "server.js"), source);
  }
  writeFileSync(join(root, "current.json"), JSON.stringify(state));
  return root;
}

async function freePort(): Promise<number> {
  return new Promise((ok) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => ok(port));
    });
  });
}

/** Another program that holds 127.0.0.1 on `port` (or any free port) until `close` is called. */
async function hold(port = 0): Promise<{ port: number; close: () => Promise<void> }> {
  // A version's health check may have connected and be waiting; server.close() would wait for it forever.
  const sockets: Socket[] = [];
  const server = createServer((socket) => sockets.push(socket));
  await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
  const { port: bound } = server.address() as { port: number };
  return {
    port: bound,
    close: () =>
      new Promise<void>((ok) => {
        server.close(() => ok());
        for (const socket of sockets) socket.destroy();
      }),
  };
}

const launch = async (root: string, timeoutMs: number) =>
  run({ root, port: await freePort(), nodeFor: () => process.execPath, timeoutMs });

describe("launcher", () => {
  it("starts a new version when the running one exits with 75, and clears pending once it answers", async () => {
    const root = rootWith(
      [
        [1, fakeServer(1, "switch", 0, 2)],
        [2, fakeServer(2, "ok", 4000)],
      ],
      { version: 1 },
    );
    const data = join(root, "data", "muster.db");
    mkdirSync(join(root, "data"));
    writeFileSync(data, Buffer.from([0, 1, 2, 250, 251]));

    expect(await launch(root, 10_000)).toBe(0);
    expect(readState(root)).toEqual({ version: 2, previous: 1 });
    expect(readFileSync(join(root, "started.txt"), "utf8")).toBe("1\n2\n");
    // Data is never part of a version, so a switch cannot change it.
    expect(readFileSync(data)).toEqual(Buffer.from([0, 1, 2, 250, 251]));
  }, 30_000);

  for (const [mode, timeoutMs] of [
    ["crash", 10_000],
    ["hang", 2000],
    ["wrong", 2000],
  ] as const) {
    it(`goes back to the previous version when a new one ${mode === "crash" ? "crashes" : mode === "hang" ? "hangs" : "reports another build"}`, async () => {
      const root = rootWith(
        [
          [1, fakeServer(1, "ok", 1500)],
          [2, fakeServer(2, mode)],
        ],
        { version: 2, previous: 1, pending: true },
      );
      const data = join(root, "data", "muster.db");
      mkdirSync(join(root, "data"));
      writeFileSync(data, "keep me");

      expect(await launch(root, timeoutMs)).toBe(0);
      expect(readState(root)).toEqual({ version: 1, failed: 2 });
      expect(readFileSync(join(root, "started.txt"), "utf8")).toContain("1\n");
      expect(readFileSync(data, "utf8")).toBe("keep me");
      // The log tells the lead why: the child ended (with its code), or it did not answer in time.
      const log = JSON.parse(readFileSync(join(root, "update-failed.json"), "utf8")) as Record<string, unknown>;
      expect(log).toMatchObject(mode === "crash" ? { build: 2, why: "exited", code: 1 } : { build: 2, why: "timeout" });
    }, 30_000);
  }

  it("does not start or mark as failed a new version when another program holds its port", async () => {
    const root = rootWith(
      [
        [1, fakeServer(1, "ok", 1500)],
        [2, fakeServer(2, "ok", 4000)],
      ],
      { version: 2, previous: 1, pending: true },
    );
    const held = await hold();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await run({ root, port: held.port, nodeFor: () => process.execPath, timeoutMs: 10_000 })).toBe(1);
      expect(readState(root)).toEqual({ version: 2, previous: 1, pending: true });
      expect(existsSync(join(root, "started.txt"))).toBe(false);
      expect(errors.mock.calls.map((call) => call.join(" ")).join("\n")).toContain(
        `Port ${held.port} is already in use`,
      );
    } finally {
      errors.mockRestore();
      await held.close();
    }
  }, 30_000);

  it("does not roll back when another program takes the port while a new version starts", async () => {
    const root = rootWith(
      [
        [1, fakeServer(1, "ok", 1500)],
        [2, fakeServer(2, "hang")],
      ],
      { version: 2, previous: 1, pending: true },
    );
    const port = await freePort();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let held: { close: () => Promise<void> } | undefined;
    const taking = setTimeout(async () => {
      held = await hold(port);
    }, 500);
    try {
      expect(await run({ root, port, nodeFor: () => process.execPath, timeoutMs: 2000 })).toBe(1);
      expect(readState(root)).toEqual({ version: 2, previous: 1, pending: true });
      expect(errors.mock.calls.map((call) => call.join(" ")).join("\n")).toContain(`Port ${port} is already in use`);
    } finally {
      clearTimeout(taking);
      errors.mockRestore();
      await held?.close();
    }
  }, 30_000);

  it("stops without marking a new version as failed when Muster is stopped while it starts", async () => {
    const root = rootWith(
      [
        [1, fakeServer(1, "ok", 1500)],
        [2, fakeServer(2, "wrong")],
      ],
      { version: 2, previous: 1, pending: true },
    );
    const started = launch(root, 10_000);
    await new Promise((wait) => setTimeout(wait, 1000));
    stop("SIGTERM");
    expect(await started).toBe(0);
    // The new version keeps its pending mark, so the next start tries it again.
    expect(readState(root)).toEqual({ version: 2, previous: 1, pending: true });
    expect(readFileSync(join(root, "started.txt"), "utf8")).toBe("2\n");
  }, 30_000);

  it("keeps the state and stops when a pending version has no previous one to go back to", async () => {
    const root = rootWith([[2, fakeServer(2, "crash")]], { version: 2, pending: true });
    expect(await launch(root, 10_000)).toBe(1);
    expect(readState(root)).toEqual({ version: 2, pending: true });
  });

  it("writes current.json without a leftover pending mark", () => {
    const root = rootWith([], {});
    writeState(root, { version: 5, previous: 4 });
    expect(readFileSync(join(root, "current.json"), "utf8")).not.toContain("pending");
  });

  it("keeps the Windows start window open when the launcher fails", () => {
    const cmd = readFileSync(join(__dirname, "..", "release", "start.cmd"), "utf8");
    expect(cmd).toMatch(/node\.exe" launcher\.mjs \|\| pause/);
  });
});
