import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Net } from "@/lib/sync/http";

const dir = mkdtempSync(join(tmpdir(), "muster-brain-push-"));
let db: typeof import("@/lib/db");
let meetings: typeof import("@/lib/meetings/store");
let brain: typeof import("@/lib/brain/store");
let github: typeof import("@/lib/brain/github");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  meetings = await import("@/lib/meetings/store");
  brain = await import("@/lib/brain/store");
  github = await import("@/lib/brain/github");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A repository in memory, answering as GitHub's REST API does. */
function fake(visibility = "private") {
  const files = new Map<string, string>();
  const calls: { method: string; url: string; auth: string }[] = [];
  const state = { visibility, refuse: 0, lost: false };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const net: Net = {
    sleep: async () => {},
    fetch: (async (url: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      calls.push({ method, url, auth: new Headers(init.headers).get("authorization") ?? "" });
      const path = url.split("/contents/")[1];
      if (!path) return reply(200, { visibility: state.visibility, private: state.visibility !== "public" });
      const name = decodeURIComponent(path);
      const there = files.get(name);
      if (method === "GET")
        return there === undefined ? reply(404, {}) : reply(200, { content: there, sha: `sha-${there.length}` });
      if (state.refuse) return reply(state.refuse, {});
      const body = JSON.parse(String(init.body)) as { content: string; sha?: string };
      if (there !== undefined && !body.sha) return reply(422, {});
      files.set(name, body.content);
      // The write lands but its answer is lost: the retry finds the file there.
      if (state.lost) {
        state.lost = false;
        return reply(500, {});
      }
      return reply(201, {});
    }) as unknown as typeof fetch,
  };
  const text = (name: string) => Buffer.from(files.get(name) ?? "", "base64").toString("utf8");
  return { net, files, calls, state, text };
}

beforeEach(() => {
  db.db().exec("DELETE FROM brain_note");
  db.saveSettings({
    githubHost: "github.com",
    githubAuth: "token",
    brainRepo: "lead/brain",
    brainHost: "github.com",
    brainInternal: false,
  });
  db.setSecret("githubToken", "test-token-123");
});

function approved(text: string, replaces: number | null = null) {
  const meetingId = meetings.addMeeting(
    { title: "Retro", day: "2026-01-05", kind: "retro" },
    { voices: ["S1"], lines: [{ voice: 0, at: 7, text: "Said." }], seconds: 10 },
  );
  brain.replaceProposed("live", meetingId, [{ kind: "decision", text, line: null, quote: "Said.", at: 7, replaces }]);
  const id = brain.listCards("live").find((c) => c.meetingId === meetingId)?.id ?? 0;
  brain.approve("live", id, "");
  return { id, meetingId };
}

describe("push", () => {
  it("writes nothing for a note that is not approved", async () => {
    const f = fake();
    expect(await github.push("live", f.net)).toEqual({ ok: true, message: "" });
    expect(f.calls).toEqual([]);
  });

  it("writes an approved note to an empty repository with the saved token", async () => {
    const f = fake();
    const { id } = approved("Ship on Thursday");
    expect(await github.push("live", f.net)).toEqual({ ok: true, message: "" });
    const note = brain.getNote("live", id);
    expect(note).toMatchObject({ repo: "lead/brain", error: "" });
    expect(f.text(note?.path ?? "")).toContain("Ship on Thursday");
    expect(f.calls.every((c) => c.auth === "Bearer test-token-123")).toBe(true);
  });

  it("uses the GHE host from Settings", async () => {
    db.saveSettings({ githubHost: "acme.ghe.com", brainHost: "acme.ghe.com" });
    const f = fake();
    approved("GHE note");
    await github.push("live", f.net);
    expect(f.calls[0]?.url).toBe("https://api.acme.ghe.com/repos/lead/brain");
    expect(github.apiBase("github.acme.com")).toBe("https://github.acme.com/api/v3");
  });

  it("writes nothing once the host changes, and says so", async () => {
    db.saveSettings({ githubHost: "github.acme.com" });
    const f = fake();
    const { id } = approved("Waits");
    expect(await github.push("live", f.net)).toEqual({
      ok: false,
      message: "Brain is off. Set it up under Settings.",
    });
    expect(f.calls).toEqual([]);
    expect(brain.getNote("live", id)?.error).toBe("Brain is off. Set it up under Settings.");
  });

  it("shows the failure on every approved note still waiting", async () => {
    const f = fake();
    f.state.refuse = 403;
    const first = approved("First waiting");
    const second = approved("Second waiting");
    expect((await github.push("live", f.net)).ok).toBe(false);
    for (const { id } of [first, second])
      expect(brain.getNote("live", id)?.error).toContain("Contents: read and write");
    expect(brain.unpushed("live").map((n) => n.id)).toEqual([first.id, second.id]);
  });

  it("refuses a public repository, and an unconfirmed internal one", async () => {
    for (const seen of ["public", "internal"]) {
      const f = fake(seen);
      const { id } = approved(`Kept ${seen}`);
      expect((await github.push("live", f.net)).ok).toBe(false);
      expect(f.files.size).toBe(0);
      expect(brain.getNote("live", id)?.error).not.toBe("");
      brain.remove("live", id);
    }
    db.saveSettings({ brainInternal: true });
    const f = fake("internal");
    approved("Confirmed");
    expect((await github.push("live", f.net)).ok).toBe(true);
    expect(f.files.size).toBe(1);
  });

  it("keeps the note after a 403, says what the token needs, and succeeds on retry", async () => {
    const f = fake();
    f.state.refuse = 403;
    const { id } = approved("Retry me");
    expect((await github.push("live", f.net)).message).toContain("Contents: read and write");
    expect(brain.getNote("live", id)?.pushedAt).toBe("");
    f.state.refuse = 0;
    expect((await github.push("live", f.net)).ok).toBe(true);
    expect(f.files.size).toBe(1);
  });

  it("makes no duplicate when the answer to a write is lost", async () => {
    const f = fake();
    f.state.lost = true;
    const { id } = approved("Once");
    expect((await github.push("live", f.net)).ok).toBe(true);
    expect(f.files.size).toBe(1);
    expect(brain.getNote("live", id)?.pushedAt).not.toBe("");
  });

  it("links a replacing note and marks the old file replaced", async () => {
    const f = fake();
    const old = approved("Old way");
    await github.push("live", f.net);
    const next = approved("New way", old.id);
    await github.push("live", f.net);
    const oldPath = brain.getNote("live", old.id)?.path ?? "";
    const newPath = brain.getNote("live", next.id)?.path ?? "";
    expect(f.text(oldPath)).toContain("status: replaced");
    expect(f.text(oldPath)).toContain("Replaced by: [[");
    expect(f.text(newPath)).toContain(`Replaces: [[${oldPath.slice("notes/".length, -3)}]]`);
  });

  it("deletes, and does not write, a note whose meeting became a 1:1", async () => {
    const f = fake();
    const { id, meetingId } = approved("Private now");
    meetings.editMeeting(meetingId, "1:1", "oneonone");
    await github.push("live", f.net);
    expect(f.calls).toEqual([]);
    expect(brain.getNote("live", id)).toBeNull();
  });
});
