import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { UpdateError } from "@/lib/update";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const env = vi.hoisted(() => ({
  host: "localhost:4747",
  root: "",
  build: 37,
  latest: 38,
  offline: false,
  calls: 0,
  /** What the fake download does, so a test can change things while the archive "comes down". */
  onInstall: (
    _root: string,
    _build: number,
    _opts?: { onProgress?: (p: { step: string; received?: number; total?: number }) => void },
  ): void | Promise<void> => {},
}));
vi.mock("@/lib/update", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/update")>();
  return {
    ...real,
    installed: () => (env.root ? { root: env.root, build: env.build } : null),
    latestBuild: async () => {
      env.calls += 1;
      if (env.offline) throw new Error("GitHub cannot be reached");
      return env.latest;
    },
    install: async (
      root: string,
      _state: unknown,
      build: number,
      _source: unknown,
      _platform: unknown,
      opts?: { onProgress?: (p: { step: string; received?: number; total?: number }) => void },
    ) => {
      await env.onInstall(root, build, opts);
    },
  };
});

const dir = mkdtempSync(join(tmpdir(), "muster-update-actions-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let recording: typeof import("@/lib/meetings/recording");
let check: typeof import("@/app/settings/check");
let route: typeof import("@/app/api/update/route");
const flags = globalThis as {
  musterUpdating?: boolean;
  musterRestarting?: boolean;
  musterLatest?: unknown;
  musterUpdate?: unknown;
  musterJobs?: Map<string, unknown>;
};

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = join(dir, "data");
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  recording = await import("@/lib/meetings/recording");
  check = await import("@/app/settings/check");
  route = await import("@/app/api/update/route");
  db.setMode("live");
  env.root = join(dir, "muster");
  mkdirSync(env.root, { recursive: true });
  writeFileSync(join(env.root, "current.json"), JSON.stringify({ version: 37 }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  env.host = "localhost:4747";
  env.latest = 38;
  env.offline = false;
  env.calls = 0;
  env.onInstall = () => {};
  flags.musterUpdating = false;
  flags.musterRestarting = false;
  flags.musterLatest = undefined;
  flags.musterUpdate = undefined;
});

const meeting = (title: string) => store.addRecording({ title, day: "2026-03-01", kind: "retro" }, 3);
const ageSound = (id: number) => {
  const old = new Date(Date.now() - 60 * 60_000);
  utimesSync(recording.soundFile(id, "live"), old, old);
};

/** Calls POST /api/update. The Origin is this computer's unless `origin` says otherwise; `null` sends none. */
async function update(opts: { host?: string; origin?: string | null } = {}) {
  const host = opts.host ?? env.host;
  const origin = opts.origin === undefined ? `http://${host}` : opts.origin;
  const headers = new Headers({ host });
  if (origin !== null) headers.set("origin", origin);
  const res = await route.POST(new Request("http://localhost:4747/api/update", { method: "POST", headers }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** Calls GET /api/update from `host`. */
async function status(host = env.host): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await route.GET(new Request("http://localhost:4747/api/update", { headers: { host } }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("GET /api/update", () => {
  it("refuses a Host that is not this computer", async () => {
    expect((await status("evil.example:4747")).status).toBe(403);
  });

  it("shows the step while an install is held, then the failure after it throws", async () => {
    let release: () => void = () => {};
    env.onInstall = async (_root, _build, opts) => {
      opts?.onProgress?.({ step: "download", received: 50, total: 200 });
      await new Promise<void>((ok) => {
        release = ok;
      });
      throw new UpdateError("", { kind: "checksum" });
    };
    const pending = update();
    await vi.waitFor(() =>
      expect(flags.musterUpdate).toMatchObject({ running: true, progress: { step: "download", received: 50 } }),
    );
    expect((await status()).body).toMatchObject({
      running: true,
      build: 38,
      progress: { step: "download", received: 50, total: 200 },
    });
    release();
    expect((await pending).body).toMatchObject({
      ok: false,
      message: "The download does not match its checksum.",
      failure: { step: "download", reason: "The download does not match its checksum." },
    });
    expect((await status()).body).toMatchObject({
      running: false,
      failure: { step: "download", reason: "The download does not match its checksum." },
    });
    expect(flags.musterUpdating).toBe(false);
  });

  it("says why when GitHub has no newer build to read", async () => {
    env.latest = 37;
    expect((await update()).body).toEqual({ ok: false, message: "Troop is already up to date." });
    expect((await status()).body).toEqual({ running: false, message: "Troop is already up to date." });
  });
});

describe("checkUpdate", () => {
  it("sends nothing and says nothing when Muster is not installed", async () => {
    const saved = env.root;
    env.root = "";
    const fetched = vi.spyOn(globalThis, "fetch");
    try {
      expect(await check.checkUpdate(true)).toEqual({ build: null, latest: null, failed: null });
      expect(fetched).not.toHaveBeenCalled();
      expect((await update()).body).toEqual({ ok: false, message: "Updates are for an installed Troop." });
    } finally {
      fetched.mockRestore();
      env.root = saved;
    }
  });

  it("remembers a failed check for an hour unless it is asked to check now", async () => {
    env.offline = true;
    expect(await check.checkUpdate(true)).toMatchObject({
      build: 37,
      latest: null,
      // The error is the reason alone (no English prefix); a plain Error has no network code, so explain() gives its generic reason.
      error: "Something unexpected went wrong.",
    });
    expect(await check.checkUpdate()).toMatchObject({ latest: null, error: expect.any(String) });
    expect(env.calls).toBe(1);
    env.offline = false;
    expect(await check.checkUpdate(true)).toEqual({ build: 37, latest: 38, failed: null });
    expect(env.calls).toBe(2);
  });
});

describe("POST /api/update", () => {
  it("refuses an Origin that is not this Muster, before anything else", async () => {
    const id = meeting("Foreign");
    recording.writeSound(id, 0, new Uint8Array(64));
    try {
      expect(await update({ origin: "http://evil.example:4747" })).toEqual({
        status: 403,
        body: { message: "Not allowed." },
      });
      expect(flags.musterUpdating).toBe(false);
      expect(env.calls).toBe(0);
    } finally {
      ageSound(id);
    }
  });

  it("refuses the Origin 'null', which a sandboxed page sends", async () => {
    expect((await update({ origin: "null" })).status).toBe(403);
    expect(env.calls).toBe(0);
  });

  it("refuses a request with no Origin", async () => {
    expect((await update({ origin: null })).status).toBe(403);
    expect(env.calls).toBe(0);
  });

  it("refuses a Host that is not this computer", async () => {
    env.host = "evil.example:4747";
    const result = await update();
    expect(result.body).toMatchObject({ ok: false, message: expect.stringMatching(/localhost/) });
  });

  it("refuses while a meeting is being recorded", async () => {
    const id = meeting("Live one");
    recording.writeSound(id, 0, new Uint8Array(64));
    expect((await update()).body).toMatchObject({ ok: false, message: expect.stringMatching(/recorded/) });
    // Its sound stops here, so that later tests see no live recording.
    ageSound(id);
  });

  it("refuses while a transcript is being made", async () => {
    flags.musterJobs ??= new Map();
    flags.musterJobs.set("live-999", {});
    try {
      expect((await update()).body).toMatchObject({ ok: false, message: expect.stringMatching(/recorded/) });
    } finally {
      flags.musterJobs.delete("live-999");
    }
  });

  it("refuses while a summary is being written", async () => {
    const id = meeting("Summarised");
    store.startJob("live", id, 2, true);
    try {
      expect((await update()).body).toMatchObject({ ok: false, message: expect.stringMatching(/summary/) });
    } finally {
      db.db("live").prepare("DELETE FROM summary_job WHERE meetingId=?").run(id);
    }
  });

  it("refuses a second click while an update runs", async () => {
    flags.musterUpdating = true;
    expect((await update()).body).toEqual({ ok: false, message: "An update is already running." });
  });

  it("clears an old failure when a new try is refused, so the top bar does not show it", async () => {
    const id = meeting("Refused try");
    recording.writeSound(id, 0, new Uint8Array(64));
    try {
      flags.musterUpdate = { running: false, failure: { step: "download", reason: "Old failure." } };
      expect((await update()).body).toMatchObject({ ok: false, message: expect.stringMatching(/recorded/) });
      expect((await status()).body).toEqual({ running: false });
    } finally {
      ageSound(id);
    }
  });

  it("leaves a running update's status alone when a second click is refused", async () => {
    const running = { running: true, build: 38, progress: { step: "download", received: 50, total: 200 } };
    flags.musterUpdating = true;
    flags.musterUpdate = running;
    expect((await update()).body).toEqual({ ok: false, message: "An update is already running." });
    expect(flags.musterUpdate).toEqual(running);
  });

  it("does not let an old abandoned recording hold the update back", async () => {
    const id = meeting("Abandoned");
    recording.writeSound(id, 0, new Uint8Array(64));
    ageSound(id);
    // Nothing newer exists, so the refusal can only come from the check itself.
    env.latest = 37;
    expect((await update()).body).toEqual({ ok: false, message: "Troop is already up to date." });
  });

  it("returns the build it installed, which is the one the page waits for, and asks to restart", async () => {
    vi.useFakeTimers();
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    try {
      expect((await update()).body).toEqual({ ok: true, message: "Restarting…", build: 38 });
      expect(flags.musterRestarting).toBe(true);
      expect(flags.musterLatest).toEqual({ at: expect.any(Number), latest: 38 });
    } finally {
      exit.mockRestore();
      vi.useRealTimers();
    }
  });

  it("puts the old state back when a meeting starts while the archive comes down", async () => {
    let id = 0;
    env.onInstall = (root) => {
      id = meeting("Started early");
      recording.writeSound(id, 0, new Uint8Array(64));
      writeFileSync(join(root, "current.json"), JSON.stringify({ version: 38, previous: 37, pending: true }));
    };
    try {
      expect((await update()).body).toMatchObject({ ok: false, message: expect.stringMatching(/waits/) });
      expect(JSON.parse(readFileSync(join(env.root, "current.json"), "utf8"))).toEqual({ version: 37 });
      expect(flags.musterRestarting).toBe(false);
    } finally {
      env.onInstall = () => {};
      ageSound(id);
    }
  });

  it("puts the old state back when a summary starts while the archive comes down", async () => {
    let id = 0;
    env.onInstall = (root) => {
      id = meeting("Summary early");
      store.startJob("live", id, 2, true);
      writeFileSync(join(root, "current.json"), JSON.stringify({ version: 38, previous: 37, pending: true }));
    };
    try {
      expect((await update()).body).toMatchObject({ ok: false, message: expect.stringMatching(/waits/) });
      expect(JSON.parse(readFileSync(join(env.root, "current.json"), "utf8"))).toEqual({ version: 37 });
      expect(flags.musterRestarting).toBe(false);
    } finally {
      env.onInstall = () => {};
      db.db("live").prepare("DELETE FROM summary_job WHERE meetingId=?").run(id);
    }
  });

  it("refuses a new recording while Muster restarts for the update", async () => {
    const meetings = await import("@/app/meetings/actions");
    flags.musterRestarting = true;
    try {
      expect(await meetings.startRecording({ title: "Late", day: "2026-03-01", kind: "retro" }, 3)).toEqual({
        ok: false,
        message: "Troop is restarting for an update. Start the recording when it is back.",
      });
    } finally {
      flags.musterRestarting = false;
    }
  });
});
