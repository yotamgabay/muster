import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ visibility: vi.fn(), push: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/brain/github", () => mocks);

const dir = mkdtempSync(join(tmpdir(), "muster-brain-route-"));
let db: typeof import("@/lib/db");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  db.setMode("live");
  db.saveSettings({ githubHost: "github.com", githubAuth: "cli", brainRepo: "", brainHost: "" }, "live");
  mocks.visibility.mockReset();
  mocks.push.mockReset();
});

async function post(body: object, origin = "http://localhost:4747") {
  const { POST } = await import("@/app/api/brain/route");
  const res = await POST(
    new Request("http://localhost:4747/api/brain", {
      method: "POST",
      headers: { host: "localhost:4747", origin },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const save = { action: "save", repo: "lead/brain", from: "live" };

describe("POST /api/brain", () => {
  it("refuses another Origin, another data set and sample data", async () => {
    expect((await post({ action: "push", from: "live" }, "http://evil.example")).status).toBe(403);
    expect((await post({ action: "push", from: "demo" })).body.ok).toBe(false);
    db.setMode("demo");
    expect((await post({ action: "push", from: "demo" })).body.ok).toBe(false);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("refuses a public repository", async () => {
    mocks.visibility.mockResolvedValue("public");
    expect((await post(save)).body.ok).toBe(false);
    expect(db.getSettings("live").brainRepo).toBe("");
  });

  it("saves an internal repository only after confirm", async () => {
    mocks.visibility.mockResolvedValue("internal");
    expect((await post(save)).body).toEqual({
      ok: false,
      confirm: true,
      message: "Everyone in your company can see this repository.",
    });
    expect(db.getSettings("live").brainRepo).toBe("");
    expect((await post({ ...save, confirmInternal: true })).body.ok).toBe(true);
    expect(db.getSettings("live")).toMatchObject({
      brainRepo: "lead/brain",
      brainHost: "github.com",
      brainInternal: true,
    });
  });

  it("needs a saved token for token sign-in, and turns off", async () => {
    db.saveSettings({ githubAuth: "token" }, "live");
    expect((await post(save)).body.ok).toBe(false);
    expect(mocks.visibility).not.toHaveBeenCalled();
    db.saveSettings({ brainRepo: "lead/brain" }, "live");
    await post({ action: "off", from: "live" });
    expect(db.getSettings("live").brainRepo).toBe("");
  });

  it("says when a failure is already on an item, and only then", async () => {
    const meetings = await import("@/lib/meetings/store");
    const { saveRun } = await import("@/lib/brain/store");
    const meetingId = meetings.addMeeting(
      { title: "Retro", day: "2026-01-05", kind: "retro" },
      { voices: ["S1"], lines: [{ voice: 0, at: 7, text: "Said." }], seconds: 10 },
    );
    saveRun("live", meetingId, "litellm:m", "Failed");
    const off = (await post({ action: "propose", meetingId, from: "live" })).body;
    expect(off).toEqual({ ok: false, message: "Brain is off for this meeting. Check it under Settings." });

    mocks.push.mockResolvedValue({ ok: false, message: "GitHub did not answer." });
    const pushed = (await post({ action: "push", from: "live" })).body;
    expect(pushed).toEqual({ ok: false, message: "GitHub did not answer.", listed: true });
  });
});
