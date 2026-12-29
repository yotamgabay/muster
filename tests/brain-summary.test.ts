import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isValidElement } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

import type { Asker } from "@/lib/meetings/models";

const mocks = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("@/lib/meetings/models", async (original) => ({
  ...(await original<typeof import("@/lib/meetings/models")>()),
  asker: () => mocks.ask,
}));

const dir = mkdtempSync(join(tmpdir(), "muster-brain-summary-"));
let db: typeof import("@/lib/db");
let meetings: typeof import("@/lib/meetings/store");
let brain: typeof import("@/lib/brain/store");
let summary: typeof import("@/lib/meetings/summary");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  meetings = await import("@/lib/meetings/store");
  brain = await import("@/lib/brain/store");
  summary = await import("@/lib/meetings/summary");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let notes: unknown[] | Error = [];
let proposals = 0;
let hold: Promise<void> | null = null;
const answer: Asker = async ({ system, last }) => {
  if (system.includes("shared memory")) {
    proposals++;
    if (hold) await hold;
    if (notes instanceof Error) throw notes;
    return { notes };
  }
  if (last) return { summary: "We talked.", changes: [] };
  return { notes: "Talk.", decisions: [], todos: [], problems: [] };
};

beforeEach(() => {
  mocks.ask.mockImplementation(answer);
  proposals = 0;
  notes = [{ kind: "decision", text: "Ship on Thursday", line: 0, replaces: 999 }];
  db.db("live").exec("DELETE FROM brain_note; DELETE FROM brain_run");
  db.saveSettings({ brainRepo: "lead/brain", brainHost: "github.com", githubHost: "github.com" }, "live");
});

const LINES = ["We ship on Thursday.", "Her bonus is late."];

async function run(model = "litellm:team/chat", kind: "retro" | "oneonone" = "retro") {
  const meetingId = meetings.addMeeting(
    { title: "Retro", day: "2026-01-05", kind },
    { voices: ["S1"], lines: LINES.map((text, i) => ({ voice: 0, at: 5 + i, text })), seconds: 10 },
  );
  const lines = meetings.listLines(meetingId).map((l) => ({ ...l, who: "Speaker 1" }));
  await summary.summarise({ meetingId, kind, model, lines, fix: false, people: [] }, true);
  return meetingId;
}
const cards = (meetingId: number) => brain.listCards("live").filter((c) => c.meetingId === meetingId);

describe("notes after a summary", () => {
  it("takes the quote and time from the transcript line, and drops an id that was never sent", async () => {
    const id = await run();
    const [first] = brain.listLines("live", id);
    notes = [{ kind: "decision", text: "Ship on Thursday", line: first?.n, replaces: 999 }];
    const again = await run();
    expect(cards(again)).toMatchObject([
      { text: "Ship on Thursday", quote: LINES[0], at: 5, replaces: null, who: "", status: "proposed" },
    ]);
  });

  it("drops forbidden and unknown-line notes", async () => {
    const id = await run();
    const [a, b] = brain.listLines("live", id);
    notes = [
      { kind: "fact", text: "Payday moved", line: b?.n, replaces: null },
      { kind: "fact", text: "Salary is paid late", line: a?.n, replaces: null },
      { kind: "fact", text: "From nowhere", line: 999, replaces: null },
    ];
    // Line numbers start again in every meeting, so the same answer fits the next one.
    expect(cards(await run())).toEqual([]);
  });

  it("asks and stores nothing without a repository, for a local model or for a 1:1", async () => {
    await run("ollama:small");
    await run("litellm:team/chat", "oneonone");
    db.saveSettings({ brainRepo: "" }, "live");
    await run();
    db.saveSettings({ brainRepo: "lead/brain", brainHost: "other.ghe.com" }, "live");
    await run();
    expect(proposals).toBe(0);
    expect(brain.listCards("live")).toEqual([]);
  });

  it("asks nothing on sample data", async () => {
    db.setMode("demo");
    db.saveSettings({ brainRepo: "lead/brain", brainHost: "github.com" }, "demo");
    await run();
    db.setMode("live");
    expect(proposals).toBe(0);
  });

  it("keeps the summary when the proposal fails", async () => {
    notes = new Error("boom");
    const id = await run();
    expect(meetings.getMeeting(id)?.summary).toBe("We talked.");
    expect(meetings.jobView(id)).toBeNull();
    expect(brain.listRuns("live")).toMatchObject([{ meetingId: id, message: "The notes could not be proposed." }]);
  });

  it("shows the summary before the notes call answers", async () => {
    let open = () => {};
    hold = new Promise<void>((resolve) => (open = resolve));
    const meetingId = meetings.addMeeting(
      { title: "Retro", day: "2026-01-05", kind: "retro" },
      { voices: ["S1"], lines: LINES.map((text, i) => ({ voice: 0, at: 5 + i, text })), seconds: 10 },
    );
    const lines = meetings.listLines(meetingId).map((l) => ({ ...l, who: "Speaker 1" }));
    const job = summary.summarise(
      { meetingId, kind: "retro", model: "litellm:team/chat", lines, fix: false, people: [] },
      true,
    );
    try {
      for (let i = 0; i < 500 && !meetings.getMeeting(meetingId)?.summary; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(meetings.getMeeting(meetingId)?.summary).toBe("We talked.");
      expect(proposals).toBe(1);
      expect(cards(meetingId)).toEqual([]);
    } finally {
      open();
      hold = null;
      await job;
    }
  });
});

describe("the meeting page", () => {
  it("adds only the count line", async () => {
    const id = await run();
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const count = async () => {
      let found = 0;
      const walk = (node: unknown) => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (!isValidElement<Record<string, unknown>>(node)) {
          if (node && typeof node === "object") Object.values(node).forEach(walk);
          return;
        }
        if (node.props.href === "/knowledge#proposed") found++;
        walk(node.props);
      };
      walk(await MeetingPage({ params: Promise.resolve({ id: String(id) }) }));
      return found;
    };
    expect(await count()).toBe(0);
    brain.replaceProposed("live", id, [
      { kind: "fact", text: "One", line: null, quote: "q", at: null, replaces: null },
    ]);
    expect(await count()).toBe(1);
  });
});
