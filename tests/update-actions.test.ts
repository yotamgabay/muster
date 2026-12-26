import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const env = vi.hoisted(() => ({ host: "localhost:4747", root: "", build: 37, latest: 38 }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: env.host }) }));
vi.mock("@/lib/update", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/update")>();
  return {
    ...real,
    installed: () => (env.root ? { root: env.root, build: env.build } : null),
    latestBuild: async () => env.latest,
  };
});

const dir = mkdtempSync(join(tmpdir(), "muster-update-actions-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let recording: typeof import("@/lib/meetings/recording");
let settings: typeof import("@/app/settings/actions");
const flags = globalThis as { musterUpdating?: boolean; musterJobs?: Map<string, unknown> };

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = join(dir, "data");
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  recording = await import("@/lib/meetings/recording");
  settings = await import("@/app/settings/actions");
  db.setMode("live");
  env.root = join(dir, "muster");
  mkdirSync(env.root, { recursive: true });
  writeFileSync(join(env.root, "current.json"), JSON.stringify({ version: 37 }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  env.host = "localhost:4747";
  env.latest = 38;
  flags.musterUpdating = false;
});

const meeting = (title: string) => store.addRecording({ title, day: "2026-03-01", kind: "retro" }, 3);

describe("checkUpdate", () => {
  it("sends nothing and says nothing when Muster is not installed", async () => {
    const saved = env.root;
    env.root = "";
    const fetched = vi.spyOn(globalThis, "fetch");
    try {
      expect(await settings.checkUpdate(true)).toEqual({ build: null, latest: null, failed: null });
      expect(fetched).not.toHaveBeenCalled();
      expect(await settings.installUpdate()).toEqual({ ok: false, message: "Updates are for an installed Muster." });
    } finally {
      fetched.mockRestore();
      env.root = saved;
    }
  });
});

describe("installUpdate", () => {
  it("refuses a Host that is not this computer", async () => {
    env.host = "evil.example:4747";
    const result = await settings.installUpdate();
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/localhost/) });
  });

  it("refuses while a meeting is being recorded", async () => {
    const id = meeting("Live one");
    recording.writeSound(id, 0, new Uint8Array(64));
    expect(await settings.installUpdate()).toMatchObject({ ok: false, message: expect.stringMatching(/recorded/) });
    // Its sound stops here, so that later tests see no live recording.
    const old = new Date(Date.now() - 60 * 60_000);
    utimesSync(recording.soundFile(id, "live"), old, old);
  });

  it("refuses while a transcript is being made", async () => {
    flags.musterJobs ??= new Map();
    flags.musterJobs.set("live-999", {});
    try {
      expect(await settings.installUpdate()).toMatchObject({ ok: false, message: expect.stringMatching(/recorded/) });
    } finally {
      flags.musterJobs.delete("live-999");
    }
  });

  it("refuses while a summary is being written", async () => {
    const id = meeting("Summarised");
    store.startJob("live", id, 2, true);
    try {
      expect(await settings.installUpdate()).toMatchObject({ ok: false, message: expect.stringMatching(/summary/) });
    } finally {
      db.db("live").prepare("DELETE FROM summary_job WHERE meetingId=?").run(id);
    }
  });

  it("refuses a second click while an update runs", async () => {
    flags.musterUpdating = true;
    expect(await settings.installUpdate()).toEqual({ ok: false, message: "An update is already running." });
  });

  it("does not let an old abandoned recording hold the update back", async () => {
    const id = meeting("Abandoned");
    recording.writeSound(id, 0, new Uint8Array(64));
    const old = new Date(Date.now() - 60 * 60_000);
    utimesSync(recording.soundFile(id, "live"), old, old);
    // Nothing newer exists, so the refusal can only come from the check itself.
    env.latest = 37;
    expect(await settings.installUpdate()).toEqual({ ok: false, message: "Muster is already up to date." });
  });
});
