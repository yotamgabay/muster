import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en", path: "/knowledge" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => env.path,
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "troop-knowledge-page-"));
let db: typeof import("@/lib/db");
let meetings: typeof import("@/lib/meetings/store");
let brain: typeof import("@/lib/brain/store");
let notes: typeof import("@/lib/knowledge/store");
let KnowledgePage: typeof import("@/app/knowledge/page").default;
let MainFrame: typeof import("@/components/main-frame").MainFrame;

/** Row keys, and the moment each quoted note links to. */
let proposed: { key: string; href: string };
let approved: { key: string; href: string };
let saved: { key: string; href: string };
let heard: string;

const render = async (note?: string) =>
  renderToStaticMarkup(await KnowledgePage({ searchParams: Promise.resolve({ note }) })).replace(/<!-- -->/g, "");
const keys = (html: string) => [...html.matchAll(/href="\/knowledge\?note=([^"]+)"/g)].map((m) => m[1]);
const opened = (html: string) => /<h1[^>]*><span dir="auto">(.*?)<\/span>/.exec(html)?.[1];
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);

/** A meeting with one spoken line, and a brain note from it. */
function brainNote(title: string, kind: "retro" | "oneonone", text: string) {
  const meetingId = meetings.addMeeting(
    { title, day: "2026-01-05", kind },
    { voices: ["S1"], lines: [{ voice: 0, at: 7, text: `Said: ${text}` }], seconds: 10 },
  );
  const line = brain.listLines("live", meetingId)[0]?.n ?? 0;
  brain.replaceProposed("live", meetingId, [
    { kind: "decision", text, line, quote: `Said: ${text}`, at: 7, replaces: null },
  ]);
  const id = Number(db.db().prepare("SELECT MAX(id) AS id FROM brain_note").get()?.id);
  return { meetingId, line, id, key: `b${id}`, href: `/meetings/${meetingId}#l${line}` };
}

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  meetings = await import("@/lib/meetings/store");
  brain = await import("@/lib/brain/store");
  notes = await import("@/lib/knowledge/store");
  KnowledgePage = (await import("@/app/knowledge/page")).default;
  MainFrame = (await import("@/components/main-frame")).MainFrame;
  db.setMode("live");

  const kept = brainNote("Planning", "retro", "Tokens live for a day");
  brain.approve("live", kept.id, "Bo");
  approved = kept;

  const decided = brainNote("Design review", "retro", "Waiting note");
  proposed = decided;
  const point = meetings.addPoint(decided.meetingId, "decision", "Release on Monday", null, null, null, decided.line);
  meetings.saveDecision(point, true);
  saved = { key: `k${notes.listNotes()[0]?.id}`, href: decided.href };

  heard = `k${notes.addNote("staging", "Staging is down again")}`;

  const private1 = brainNote("Private talk", "oneonone", "Secret between two");
  brain.approve("live", private1.id, "");
  brainNote("Private talk", "oneonone", "Another secret");
});
beforeEach(() => {
  env.lang = "en";
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the Knowledge screen", () => {
  it("lists each kind of note with its source, the proposed one first", async () => {
    const html = await render();
    expect(keys(html)[0]).toBe(proposed.key);
    expect(keys(html).sort()).toEqual([proposed.key, approved.key, saved.key, heard].sort());
    expect(html).toContain("Proposed · Design review");
    expect(html).toContain("Planning");
    expect(html).toContain("Release on Monday");
    expect(html).toContain("Heard while listening");
  });

  it("opens the note asked for, or else the first", async () => {
    expect(opened(await render(heard))).toBe("staging");
    expect(opened(await render())).toBe("Waiting note");
    expect(opened(await render("b999"))).toBe("Waiting note");
  });

  it("quotes a note and links to its moment, except one heard while listening", async () => {
    for (const note of [proposed, saved, approved]) {
      const html = await render(note.key);
      expect(html).toContain("Said: ");
      expect(html).toContain(`href="${note.href}"`);
    }
    const html = await render(heard);
    expect(html).toContain("Staging is down again");
    expect(html).not.toContain('href="/meetings/');
  });

  it("keeps a saved decision's meeting and link after its text is edited", async () => {
    const pointId = Number(
      db
        .db()
        .prepare("SELECT id FROM meeting_point WHERE noteId = ?")
        .get(Number(saved.key.slice(1)))?.id,
    );
    expect(meetings.editPoint(pointId, { text: "Release on Tuesday" })).toBe(true);
    const html = await render(saved.key);
    expect(opened(html)).toBe("Release on Monday");
    expect(html).toContain("Said: ");
    expect(html).toContain(`href="${saved.href}"`);
  });

  it("keeps the actions, the search and the listening switch", async () => {
    const first = await render();
    expect(buttons(first)).toEqual(expect.arrayContaining(["Approve", "Edit", "Dismiss"]));
    expect(first).toContain('type="search"');
    expect(first).toContain('role="switch"');
    expect(buttons(await render(heard))).toContain("Delete note");
    expect(buttons(await render(approved.key))).not.toContain("Approve");
  });

  it("offers to try a failed push and a failed run again", async () => {
    brain.markError("live", Number(approved.key.slice(1)), "GitHub said no");
    const failed = await render(approved.key);
    expect(failed).toContain("GitHub said no");
    expect(buttons(failed)).toContain("Try again");

    const meetingId = meetings.addMeeting(
      { title: "Sync", day: "2026-01-06", kind: "other" },
      { voices: ["S1"], lines: [{ voice: 0, at: 1, text: "Hello." }], seconds: 5 },
    );
    brain.saveRun("live", meetingId, "m", "The notes could not be proposed.");
    const run = await render(`r${meetingId}`);
    expect(opened(run)).toBe("Sync");
    expect(buttons(run)).toContain("Try again");
    expect(keys(run).slice(0, 3)).toEqual([proposed.key, approved.key, `r${meetingId}`]);
  });

  it("speaks Hebrew, and the frame leaves its direction to the page", async () => {
    env.lang = "he";
    const html = await render();
    expect(html).toContain(he.knowledge.proposed);
    expect(html).toContain(he.knowledge.approve);
    expect(html).toContain(he.nav.knowledge);
    expect(renderToStaticMarkup(createElement(MainFrame, null, "x"))).not.toContain('dir="ltr"');
  });

  it("never shows a note from a 1:1", async () => {
    const html = await render();
    expect(html).not.toContain("Secret between two");
    expect(html).not.toContain("Another secret");
  });

  it("shows no switch and no notes on sample data", async () => {
    db.setMode("demo");
    const html = await render();
    expect(html).not.toContain('role="switch"');
    expect(keys(html)).toEqual([]);
    db.setMode("live");
  });
});
