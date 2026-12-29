import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  explain,
  failedReason,
  install,
  latestBuild,
  readState,
  type Source,
  UpdateError,
  writeState,
} from "@/lib/update";

const ARCHIVE = "muster-linux-x64.tar.gz";
const scratch = mkdtempSync(join(tmpdir(), "muster-update-"));
let server: Server;
let source: Source;
/** Answers for the fake GitHub, by path. */
const routes = new Map<string, (res: ServerResponse, req: IncomingMessage) => void>();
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
    if (route) route(res, req);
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
      await expect(install(root, before, 38, source, "linux", { waits: [0, 0] })).rejects.toThrow();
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

describe("install steps and failures", () => {
  const tiny = { waits: [0, 0], stallMs: 10_000 };
  const archive38 = archiveOf(38);
  /** Counts the requests for one path, then answers with `answer`. */
  function counted(path: string, answer: (res: ServerResponse, req: IncomingMessage, n: number) => void) {
    let hits = 0;
    routes.set(path, (res, req) => answer(res, req, ++hits));
    return () => hits;
  }
  /** Sends half the archive, then drops the connection once the client has those bytes on disk. */
  function cutter(root: string) {
    let open: ServerResponse | undefined;
    let count = 0;
    const half = Math.floor(archive38.length / 2);
    const file = join(root, "tmp", ARCHIVE);
    const cut = (res: ServerResponse) => {
      res.writeHead(200, { "content-length": archive38.length });
      open = res;
      res.write(archive38.subarray(0, half));
    };
    const onProgress = (p: { received?: number }) => {
      if (!open || (p.received ?? 0) < half) return;
      const res = open;
      open = undefined;
      const drop = () => {
        if (res.destroyed) return;
        if (!existsSync(file) || statSync(file).size < half) {
          setImmediate(drop);
          return;
        }
        res.destroy();
        count += 1;
      };
      drop();
    };
    return { cut, onProgress, drops: () => count, half };
  }
  const archivePath = `/downloads/build-38/${ARCHIVE}`;
  const whole = (res: ServerResponse) => {
    res.writeHead(200, { "content-length": archive38.length });
    res.end(archive38);
  };
  const caught = async (p: Promise<unknown>): Promise<unknown> =>
    p.then(
      () => undefined,
      (e: unknown) => e,
    );

  it("reports the download, then the check, then unpacking, with the bytes so far", async () => {
    publish(38, archive38);
    const root = freshRoot();
    const seen: Array<{ step: string; received?: number; total?: number }> = [];
    await install(root, readState(root), 38, source, "linux", { ...tiny, onProgress: (p) => seen.push(p) });
    const steps = seen.map((p) => p.step);
    expect(steps).toContain("download");
    expect(steps).toContain("verify");
    expect(steps.indexOf("verify")).toBeGreaterThan(steps.indexOf("download"));
    expect(steps.indexOf("unpack")).toBeGreaterThan(steps.indexOf("verify"));
    const bytes = seen.filter((p) => p.step === "download" && p.received !== undefined);
    const received = bytes.map((p) => p.received ?? 0);
    expect(received).toEqual([...received].sort((a, b) => a - b));
    expect(bytes.at(-1)).toMatchObject({ received: archive38.length, total: archive38.length });
  });

  it("retries a 503 and installs when the next try works", async () => {
    publish(38, archive38);
    const hits = counted(archivePath, (res, _req, n) => {
      if (n <= 2) {
        res.writeHead(503);
        res.end();
      } else whole(res);
    });
    const root = freshRoot();
    await install(root, readState(root), 38, source, "linux", tiny);
    expect(readState(root)).toEqual({ version: 38, previous: 37, pending: true });
    expect(hits()).toBe(3);
  });

  it("resumes a cut download with Range, and starts over when the server ignores Range", async () => {
    const half = Math.floor(archive38.length / 2);
    const ranges: string[] = [];
    publish(38, archive38);
    const root = freshRoot();
    const first = cutter(root);
    counted(archivePath, (res, req, n) => {
      ranges.push(req.headers.range ?? "");
      if (n === 1) {
        first.cut(res);
        return;
      }
      const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1]);
      res.writeHead(206, {
        "content-range": `bytes ${from}-${archive38.length - 1}/${archive38.length}`,
        "content-length": archive38.length - from,
      });
      res.end(archive38.subarray(from));
    });
    await install(root, readState(root), 38, source, "linux", { ...tiny, onProgress: first.onProgress });
    expect(first.drops()).toBe(1);
    expect(ranges[1]).toBe(`bytes=${half}-`);
    expect(readState(root)).toEqual({ version: 38, previous: 37, pending: true });

    // Same cut, but the server ignores Range and sends everything again.
    routes.clear();
    publish(38, archive38);
    const again = freshRoot();
    const second = cutter(again);
    counted(archivePath, (res, _req, n) => {
      if (n === 1) second.cut(res);
      else whole(res);
    });
    await install(again, readState(again), 38, source, "linux", { ...tiny, onProgress: second.onProgress });
    expect(second.drops()).toBe(1);
    expect(readState(again)).toEqual({ version: 38, previous: 37, pending: true });
  });

  it("fails a stalled body as a timeout after its retries", async () => {
    publish(38, archive38);
    const stall = counted(archivePath, (res) => {
      res.writeHead(200, { "content-length": archive38.length });
      setTimeout(() => res.destroy(), 5000);
    });
    const root = freshRoot();
    const error = await caught(install(root, readState(root), 38, source, "linux", { ...tiny, stallMs: 500 }));
    expect(explain(error, "download").reason).toMatch(/stopped responding/);
    expect(stall()).toBe(3);
    expect(readState(root)).toEqual({ version: 37 });
  });

  it("says the download was cut short when the connection drops after some bytes, every try", async () => {
    publish(38, archive38);
    const root = freshRoot();
    const cut = cutter(root);
    const hits = counted(archivePath, (res) => cut.cut(res));
    const error = await caught(
      install(root, readState(root), 38, source, "linux", { ...tiny, onProgress: cut.onProgress }),
    );
    expect(explain(error, "download").reason).toBe("The download was cut short.");
    expect(hits()).toBe(3);
    expect(cut.drops()).toBe(3);
    expect(readState(root)).toEqual({ version: 37 });
  });

  it("fetches a wrong checksum twice, then fails and leaves current.json alone", async () => {
    publish(38, archive38);
    send(`/downloads/build-38/${ARCHIVE}.sha256`, `${"0".repeat(64)}  ${ARCHIVE}\n`);
    const hits = counted(archivePath, (res) => whole(res));
    const root = freshRoot();
    const error = await caught(install(root, readState(root), 38, source, "linux", tiny));
    expect(explain(error, "verify").reason).toMatch(/checksum/);
    expect(hits()).toBe(2);
    expect(readState(root)).toEqual({ version: 37 });
  });

  it("reads the newest release from its web page when the API is rate limited, and says when it resets", async () => {
    const reset = Math.floor(Date.now() / 1000) + 3600;
    routes.set("/release-page", (res) => {
      res.writeHead(302, { location: "/yotamgabay/muster/releases/tag/build-38" });
      res.end();
    });
    routes.set("/repos/yotamgabay/muster/releases/latest", (res) => {
      res.writeHead(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) });
      res.end();
    });
    expect(await latestBuild({ ...source, latest: `${source.api}/release-page` }, tiny.waits)).toBe(38);

    const error = await caught(latestBuild(source, tiny.waits));
    expect(explain(error, "check").reason).toMatch(/limiting requests until \d\d:\d\d/);
  });

  it("names the HTTP status and makes one request for a 404", async () => {
    const hits = counted("/repos/yotamgabay/muster/releases/latest", (res) => {
      res.writeHead(404);
      res.end();
    });
    const error = await caught(latestBuild(source, tiny.waits));
    expect(explain(error, "check").reason).toContain("404");
    expect(hits()).toBe(1);
  });

  it("says the disk is full, and does not retry, when the download cannot be written", async () => {
    publish(38, archive38);
    const hits = counted(archivePath, (res) => whole(res));
    const full = () =>
      new Writable({
        write(_chunk, _encoding, done) {
          done(Object.assign(new Error("no space left"), { code: "ENOSPC" }));
        },
      });
    const root = freshRoot();
    const error = await caught(install(root, readState(root), 38, source, "linux", { ...tiny, sink: full }));
    expect(explain(error, "download").advice).toMatch(/disk space/);
    expect(hits()).toBe(1);
  });

  it("retries a rename that Windows refuses while a file is locked, and explains it when it never works", async () => {
    publish(38, archive38);
    let refused = 0;
    const locked = (from: string, to: string) => {
      if (refused < 2) {
        refused += 1;
        throw Object.assign(new Error("resource busy"), { code: "EPERM" });
      }
      renameSync(from, to);
    };
    const root = freshRoot();
    await install(root, readState(root), 38, source, "linux", { ...tiny, waits: [0, 0, 0], rename: locked });
    expect(readState(root)).toEqual({ version: 38, previous: 37, pending: true });

    const stuck = freshRoot();
    const error = await caught(
      install(stuck, readState(stuck), 38, source, "linux", {
        ...tiny,
        rename: () => {
          throw Object.assign(new Error("resource busy"), { code: "EPERM" });
        },
      }),
    );
    expect(readState(stuck)).toEqual({ version: 37 });
    // Windows is faked only for the wording: the install itself ran on this computer.
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      expect(explain(error, "unpack").reason).toMatch(/locked/);
    } finally {
      if (platform) Object.defineProperty(process, "platform", platform);
    }
  });

  it("explains certificate, proxy and DNS failures without any URL, path or message in the details", () => {
    const certificate = new TypeError("fetch failed", {
      cause: Object.assign(new Error("unable to get local issuer certificate"), {
        code: "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
      }),
    });
    const proxy = new UpdateError("The download answered 407.", { status: 407 });
    const blocked = new TypeError("fetch failed", { cause: new Error("Proxy response (403)") });
    const dns = new TypeError("fetch failed", {
      cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${new URL(source.api).host}`), { code: "ENOTFOUND" }),
    });
    const offline = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect EHOSTUNREACH"), { code: "EHOSTUNREACH" }),
    });
    const cases = [
      { error: certificate, reason: /certificate/, advice: /certificate store/ },
      { error: proxy, reason: /proxy/, advice: /IT/ },
      { error: blocked, reason: /^A proxy refused the connection \(403\)\.$/, advice: /IT/ },
      { error: dns, reason: /Could not reach GitHub/, advice: /internet/ },
      { error: offline, reason: /Could not reach GitHub/, advice: /internet/ },
    ];
    for (const { error, reason, advice } of cases) {
      const found = explain(error, "check", 38);
      expect(found.reason).toMatch(reason);
      expect(found.advice).toMatch(advice);
      expect(found.details).toContain("build 38");
      // The cause code (UNABLE_TO_GET_ISSUER_CERT_LOCALLY) belongs in the details; the error's message does not.
      expect(found.details).not.toMatch(/https?:|\/|github|127\.0\.0\.1|getaddrinfo|certificate|fetch failed/i);
    }
    expect(explain(certificate, "check").details).toContain("code UNABLE_TO_GET_ISSUER_CERT_LOCALLY");
    expect(explain(dns, "check").details).toContain("code ENOTFOUND");
  });

  it("reads the launcher's reason for a version it gave up on, and ignores a log about another build or junk", () => {
    const root = freshRoot();
    expect(failedReason(root, 38)).toBeUndefined();
    writeFileSync(join(root, "update-failed.json"), JSON.stringify({ build: 38, why: "exited", code: 3 }));
    expect(failedReason(root, 38)).toMatch(/code 3/);
    expect(failedReason(root, 39)).toBeUndefined();
    writeFileSync(join(root, "update-failed.json"), "not json {");
    expect(failedReason(root, 38)).toBeUndefined();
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
