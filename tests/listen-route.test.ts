import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// No worker is started here: spawn is replaced, so no speech model runs.
const mocks = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: mocks.spawn,
}));

const ORIGIN = "http://localhost:4747";
const dir = mkdtempSync(join(tmpdir(), "troop-listen-"));
let db: typeof import("@/lib/db");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => mocks.spawn.mockReset());

/** Calls POST or DELETE on /api/listen. The Origin is this computer's unless `origin` says otherwise; `null` sends none. */
async function call(
  method: "POST" | "DELETE",
  {
    origin = ORIGIN,
    query = "",
    body = new Uint8Array(3_200),
  }: { origin?: string | null; query?: string; body?: Uint8Array<ArrayBuffer> } = {},
) {
  const headers = new Headers({ host: "localhost:4747" });
  if (origin !== null) headers.set("origin", origin);
  const route = await import("@/app/api/listen/route");
  const req = new Request(`http://localhost:4747/api/listen${query}`, {
    method,
    headers,
    body: method === "POST" ? body : undefined,
  });
  const res = method === "POST" ? await route.POST(req) : await route.DELETE(req);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("POST /api/listen", () => {
  it("refuses a wrong or missing Origin with 403, and starts no worker", async () => {
    expect(await call("POST", { origin: "http://evil.example:4747" })).toEqual({
      status: 403,
      body: { message: "Not allowed." },
    });
    expect(await call("POST", { origin: null })).toMatchObject({ status: 403 });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("refuses on sample data, and starts no worker", async () => {
    db.setMode("demo");
    try {
      expect(await call("POST")).toMatchObject({ status: 409, body: { code: "DEMO" } });
      expect(mocks.spawn).not.toHaveBeenCalled();
    } finally {
      db.setMode("live");
    }
  });

  it("refuses while a meeting is transcribed, and starts no worker", async () => {
    const jobs = globalThis as { musterJobs?: Map<string, unknown> };
    jobs.musterJobs ??= new Map();
    jobs.musterJobs.set("live-1", {});
    try {
      expect(await call("POST")).toMatchObject({ status: 409, body: { code: "BUSY" } });
      expect(mocks.spawn).not.toHaveBeenCalled();
    } finally {
      jobs.musterJobs.delete("live-1");
    }
  });

  it("refuses while a question is being spoken, and starts no worker", async () => {
    const talk = globalThis as { musterTalking?: boolean };
    talk.musterTalking = true;
    try {
      expect(await call("POST")).toMatchObject({ status: 409, body: { code: "BUSY" } });
      expect(mocks.spawn).not.toHaveBeenCalled();
    } finally {
      talk.musterTalking = false;
    }
  });

  it("refuses sound that is too big, and starts no worker", async () => {
    expect((await call("POST", { body: new Uint8Array(1_048_578) })).status).toBe(413);
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/listen", () => {
  it("refuses a foreign Origin", async () => {
    expect(await call("DELETE", { origin: "http://evil.example:4747" })).toMatchObject({ status: 403 });
  });

  it("stops listening with no notes removed, and forgets the last two minutes with ?forget=1", async () => {
    expect(await call("DELETE")).toEqual({ status: 200, body: { removed: 0 } });
    expect(await call("DELETE", { query: "?forget=1" })).toEqual({ status: 200, body: { removed: 0 } });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});
