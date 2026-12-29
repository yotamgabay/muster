/**
 * Packs a finished `MUSTER_RELEASE=1 npm run build` into the archive that Troop installs:
 *
 *   node release/pack.mjs <build number>
 *
 * Writes release-out/muster-<linux|win>-x64.tar.gz and a .sha256 beside it. The archive holds the muster folder:
 * launcher, setup, start scripts, current.json and one versions/<build> folder with the server and the transcription worker.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { folderOf, healthy } from "./launcher.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const build = Number(process.argv[2]);
if (!Number.isInteger(build) || build < 1 || build > 999999)
  throw new Error("Give the build number, from 1 to 999999.");

const system = process.platform === "win32" ? "win" : "linux";
const name = `muster-${system}-x64.tar.gz`;
const nodeName = process.platform === "win32" ? "node.exe" : "node";
const outDir = join(root, "release-out");
const stage = mkdtempSync(join(tmpdir(), "muster-pack-"));
const muster = join(stage, "muster");
const dir = join(muster, "versions", folderOf(build));

function need(path) {
  if (!existsSync(path)) throw new Error(`${path} is missing. Run MUSTER_RELEASE=1 npm run build first.`);
  return path;
}
function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(need(from), to, { recursive: true, dereference: true });
}
function freePort() {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.on("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

try {
  // The version folder: what the standalone server needs, plus what the worker loads by itself.
  copy(join(root, ".next", "standalone"), dir);
  copy(join(root, ".next", "static"), join(dir, ".next", "static"));
  copy(join(root, "public"), join(dir, "public"));
  copy(join(root, "src", "worker"), join(dir, "src", "worker"));
  copy(join(root, "src", "lib", "types.ts"), join(dir, "src", "lib", "types.ts"));
  copy(join(root, "node_modules", "sherpa-onnx-node"), join(dir, "node_modules", "sherpa-onnx-node"));
  copy(join(root, "node_modules", `sherpa-onnx-${system}-x64`), join(dir, "node_modules", `sherpa-onnx-${system}-x64`));
  copyFileSync(process.execPath, join(dir, nodeName));
  writeFileSync(join(dir, "version.json"), `${JSON.stringify({ build })}\n`);

  // The install folder around it. Data is never part of a release.
  copy(join(root, "release", "launcher.mjs"), join(muster, "launcher.mjs"));
  copy(join(root, "release", "start.sh"), join(muster, "start.sh"));
  copy(join(root, "release", "start.cmd"), join(muster, "start.cmd"));
  copy(join(root, "release", "setup.mjs"), join(muster, "setup.mjs"));
  chmodSync(join(muster, "start.sh"), 0o755);
  // The same three files travel inside the version too: an update that unpacks it refreshes the install folder from them.
  for (const file of ["launcher.mjs", "start.sh", "start.cmd"])
    copy(join(root, "release", file), join(dir, "install", file));
  chmodSync(join(dir, "install", "start.sh"), 0o755);
  writeFileSync(join(muster, "current.json"), `${JSON.stringify({ version: build }, null, 2)}\n`);
  for (const folder of [muster, dir]) rmSync(join(folder, "data"), { recursive: true, force: true });
  for (const folder of [muster, dir])
    for (const file of readdirSync(folder)) if (file.startsWith(".env")) rmSync(join(folder, file), { force: true });

  // The packed server must start and the worker's native module must load, before anyone gets the archive.
  const node = join(dir, nodeName);
  execFileSync(node, ["-e", "require('sherpa-onnx-node')"], { cwd: dir, stdio: "pipe" });
  const data = mkdtempSync(join(tmpdir(), "muster-smoke-"));
  const port = await freePort();
  const server = spawn(node, ["--use-system-ca", "server.js"], {
    cwd: dir,
    env: { ...process.env, MUSTER_ROOT: muster, MUSTER_DATA_DIR: data, HOSTNAME: "127.0.0.1", PORT: String(port) },
    stdio: "ignore",
  });
  // Resolves when the server has really ended: on Windows a file it still has open cannot be removed.
  const ended = new Promise((done) => {
    server.once("exit", done);
    server.once("error", done);
  });
  try {
    if (!(await healthy(port, build, 120_000))) throw new Error(`The packed server did not answer as build ${build}.`);
  } finally {
    server.kill();
    await ended;
    rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  // Symlinks are followed, so the archive has no links that the other system cannot read.
  mkdirSync(outDir, { recursive: true });
  const archive = join(outDir, name);
  rmSync(archive, { force: true });
  const tar =
    process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  const made = spawnSync(tar, ["-czhf", archive, "muster"], { cwd: stage, stdio: "inherit" });
  if (made.status !== 0) throw new Error("tar could not make the archive.");

  const digest = createHash("sha256").update(readFileSync(archive)).digest("hex");
  writeFileSync(`${archive}.sha256`, `${digest}  ${name}\n`);
  console.log(`Wrote ${archive} (build ${build}, sha256 ${digest}).`);
} finally {
  rmSync(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
