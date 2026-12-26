import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { install, latestBuild, readState, type Source, writeState } from "@/lib/update";

const ARCHIVE = "muster-linux-x64.tar.gz";
const scratch = mkdtempSync(join(tmpdir(), "muster-update-"));
let server: Server;
let source: Source;
/** Answers for the fake GitHub, by path. */
const routes = new Map<string, (res: ServerResponse) => void>();
const send = (path: string, body: string | Buffer, status = 200) =>
  routes.set(path, (res) => {
    res.writeHead(status, { "content-length": Buffer.byteLength(body) });
    res.end(body);
  });

/** A release archive as release/pack.mjs makes it: muster/versions/<padded build> with a version.json. */
function archiveOf(build: number): Buffer {
  const stage = mkdtempSync(join(scratch, "stage-"));
  const folder = join(stage, "muster", "versions", String(build).padStart(6, "0"));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "version.json"), JSON.stringify({ build }));
  writeFileSync(join(folder, "server.js"), "// fake server\n");
  writeFileSync(join(stage, "muster", "launcher.mjs"), "// fake launcher\n");
  writeFileSync(join(stage, "muster", "current.json"), JSON.stringify({ version: build }));
  const file = join(stage, ARCHIVE);
  const made = spawnSync("tar", ["-czf", file, "muster"], { cwd: stage });
  if (made.status !== 0) throw new Error("tar failed in the test");
  return readFileSync(file);
}
const sha = (bytes: Buffer) => `${createHash("sha256").update(bytes).digest("hex")}  ${ARCHIVE}\n`;

/** Serves build 38 the way the GitHub release does. */
function publish(build: number, archive = archiveOf(build)) {
  send("/repos/yotamgabay/muster/releases/latest", JSON.stringify({ tag_name: `build-${build}` }));
  send(`/downloads/build-${build}/${ARCHIVE}`, archive);
  send(`/downloads/build-${build}/${ARCHIVE}.sha256`, sha(archive));
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const route = routes.get(req.url ?? "");
    if (route) route(res);
    else {
      res.writeHead(404);
      res.end("not here");
    }
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  source = { api: base, downloads: `${base}/downloads` };
});
afterAll(() => {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});
beforeEach(() => routes.clear());

/** A Muster folder with build 37 running, the way the launcher leaves it. */
function freshRoot(): string {
  const root = mkdtempSync(join(scratch, "root-"));
  mkdirSync(join(root, "versions", "000037"), { recursive: true });
  writeFileSync(join(root, "versions", "000037", "version.json"), JSON.stringify({ build: 37 }));
  writeState(root, { version: 37 });
  return root;
}
const listing = (root: string) => readdirSync(join(root, "versions")).sort();

describe("latestBuild", () => {
  it("returns n for a build-n release and null for any other tag", async () => {
    publish(38);
    expect(await latestBuild(source)).toBe(38);
    for (const tag of ["models-he-1", "build-x", "build-1234567", "v38"]) {
      send("/repos/yotamgabay/muster/releases/latest", JSON.stringify({ tag_name: tag }));
      expect(await latestBuild(source)).toBeNull();
    }
  });

  it("fails when GitHub cannot be reached", async () => {
    await expect(latestBuild({ ...source, api: "http://127.0.0.1:1" })).rejects.toThrow();
  });

  it("fails when GitHub has no release yet", async () => {
    await expect(latestBuild(source)).rejects.toThrow(/404/);
  });
});

describe("install", () => {
  it("unpacks a good release beside the old version and marks it pending, with the old one as previous", async () => {
    publish(38);
    const root = freshRoot();
    mkdirSync(join(root, "data"));
    writeFileSync(join(root, "data", "muster.db"), Buffer.from([1, 2, 3, 250]));
    await install(root, readState(root), 38, source, "linux");
    expect(existsSync(join(root, "versions", "000038", "version.json"))).toBe(true);
    expect(readFileSync(join(root, "versions", "000037", "version.json"), "utf8")).toContain("37");
    expect(readState(root)).toEqual({ version: 38, previous: 37, pending: true });
    expect(existsSync(join(root, "tmp"))).toBe(false);
    // Data is never touched by an install.
    expect(readFileSync(join(root, "data", "muster.db"))).toEqual(Buffer.from([1, 2, 3, 250]));
  });

  it("leaves current.json and versions alone when the checksum is wrong, the file is missing or it is cut short", async () => {
    const archive = archiveOf(38);
    const cases: Array<() => void> = [
      () => {
        send(`/downloads/build-38/${ARCHIVE}`, archive);
        send(`/downloads/build-38/${ARCHIVE}.sha256`, `${"0".repeat(64)}  ${ARCHIVE}\n`);
      },
      () => {
        send("/repos/yotamgabay/muster/releases/latest", JSON.stringify({ tag_name: "build-38" }));
        send(`/downloads/build-38/${ARCHIVE}.sha256`, sha(archive));
        send(`/downloads/build-38/${ARCHIVE}`, "gone", 404);
      },
      () => {
        publish(38, archive);
        routes.set(`/downloads/build-38/${ARCHIVE}`, (res) => {
          res.writeHead(200, { "content-length": archive.length });
          res.write(archive.subarray(0, Math.floor(archive.length / 2)));
          setTimeout(() => res.destroy(), 20);
        });
      },
    ];
    for (const arrange of cases) {
      routes.clear();
      arrange();
      const root = freshRoot();
      const before = readState(root);
      await expect(install(root, before, 38, source, "linux")).rejects.toThrow();
      expect(readState(root)).toEqual(before);
      expect(listing(root)).toEqual(["000037"]);
      expect(existsSync(join(root, "tmp"))).toBe(false);
    }
  });

  it("removes a folder left by an earlier try, but never the version in use", async () => {
    publish(38);
    const root = freshRoot();
    mkdirSync(join(root, "versions", "000038"));
    writeFileSync(join(root, "versions", "000038", "stale.txt"), "old try");
    await install(root, readState(root), 38, source, "linux");
    expect(existsSync(join(root, "versions", "000038", "stale.txt"))).toBe(false);
    await expect(install(root, { version: 38 }, 38, source, "linux")).rejects.toThrow(/in use/);
    expect(existsSync(join(root, "versions", "000038", "version.json"))).toBe(true);
  });
});

describe("the release workflow", () => {
  it("builds both systems on a push to main and publishes the four files", () => {
    const yml = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
    expect(yml).toMatch(/push:\s*\n\s*branches: \[main\]/);
    expect(yml).toContain("ubuntu-latest");
    expect(yml).toContain("windows-latest");
    expect(yml).toContain("MUSTER_RELEASE");
    expect(yml).toContain("node release/pack.mjs");
    for (const file of [
      "out/muster-linux-x64.tar.gz",
      "out/muster-linux-x64.tar.gz.sha256",
      "out/muster-win-x64.tar.gz",
      "out/muster-win-x64.tar.gz.sha256",
    ])
      expect(yml).toContain(file);
  });
});
