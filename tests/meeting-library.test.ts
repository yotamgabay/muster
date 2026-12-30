import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  params: new URLSearchParams(),
  path: "/meetings",
  lang: "en",
  events: vi.fn(),
  record: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => env.params,
  usePathname: () => env.path,
}));
vi.mock("@/lib/google", async (original) => ({
  ...(await original<typeof import("@/lib/google")>()),
  dayEvents: env.events,
}));
vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({ id: 0, status: "idle", seconds: 0 }),
  record: env.record,
  sendFile: vi.fn(),
}));
vi.mock("@/app/meetings/auto-record", async (original) => {
  const actual = await original<typeof import("@/app/meetings/auto-record")>();
  // A server render has no client store, so the card reads the armed state directly.
  return { ...actual, useArmed: () => actual.armed() };
});

const dir = mkdtempSync(join(tmpdir(), "troop-library-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let calendar: typeof import("@/app/meetings/calendar-actions");
let Page: typeof import("@/app/meetings/page").default;
let strings: typeof import("@/components/strings");

// Loaded here, after the data folder is set.
beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  // A meeting table from before recordings had a time.
  const old = new DatabaseSync(join(dir, "muster.db"));
  old.exec(`CREATE TABLE meeting (id INTEGER PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', missed INTEGER NOT NULL DEFAULT 0);
    INSERT INTO meeting (id, title, day, kind) VALUES (1, 'Old retro', '2026-01-05', 'retro');`);
  old.close();
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  calendar = await import("@/app/meetings/calendar-actions");
  Page = (await import("@/app/meetings/page")).default;
  strings = await import("@/components/strings");
  db.setMode("live");
  env.events.mockRejectedValue(new Error("not connected"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  env.lang = "en";
  env.params = new URLSearchParams();
  vi.useRealTimers();
});

const render = async (query: { q?: string } = {}) => {
  const page = (await Page({ searchParams: Promise.resolve(query) })) as ReactElement;
  const lang = env.lang as "en" | "he";
  return renderToStaticMarkup(createElement(strings.StringsProvider, { lang }, page));
};
const add = (title: string, day: string, at: number | null = 0) =>
  store.addMeeting(
    { title, day, kind: "other" },
    { seconds: 120, voices: ["Speaker 1"], lines: [{ voice: 0, at, text: "We ship zqword on Friday." }] },
  );
const row = (id: number) => store.libraryRows().find((m) => m.id === id);

describe("the library", () => {
  it("opens meetings from before times were kept, and stamps a new recording only", () => {
    expect(row(1)).toMatchObject({ title: "Old retro", time: "" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 29, 9, 5));
    const about = { title: "Live", day: "2026-12-29", kind: "other" as const };
    expect(row(store.addRecording(about, 0))?.time).toBe("09:05");
    expect(row(store.addRecording(about, 0, false))?.time).toBe("");
    for (const m of store.libraryRows()) if (m.id !== 1) store.deleteMeeting(m.id);
  });

  it("groups by day, newest first, with names, a strip, counts and what is to check", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 29, 12, 0));
    add("Planning today", "2026-12-29");
    add("Yesterday sync", "2026-12-28");
    const id = add("Sunday design", "2026-12-27");
    const out = await render();
    const order = ["Today", "Planning today", "Yesterday", "Yesterday sync", "Sunday, 27 December", "Sunday design"];
    const places = order.map((s) => out.indexOf(`${s}<`));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places.every((p) => p >= 0)).toBe(true);
    expect(out).toContain("2 min, Voice 1");
    expect(out).toContain('d="M0 6H66.7"');
    expect(out).toContain("1 voice to name");

    const removed = store.addPoint(id, "todo", "Removed");
    store.setPointState(removed, "dismissed");
    store.setPointDone(store.addPoint(id, "todo", "Done"), true);
    store.addPoint(id, "todo", "Open");
    store.addPoint(id, "decision", "Ship it");
    expect(row(id)).toMatchObject({ counts: { todo: 2, decision: 1, question: 0 }, toCheck: 1 });
    expect(await render()).toContain("1 task to check");
    store.addPoint(id, "todo", "Another");
    expect(await render()).toContain("2 tasks to check");
    env.lang = "he";
    const hebrew = await render();
    expect(hebrew).toContain("2 משימות לבדיקה");
    expect(hebrew).toContain("קול אחד לזיהוי");
    expect(hebrew).toContain("היום");
  });

  it("has no strip for an untimed transcript", async () => {
    const { stripOf } = await import("@/app/meetings/library-data");
    const id = add("Untimed", "2026-12-01", null);
    expect(stripOf(row(id) as NonNullable<ReturnType<typeof row>>)).toEqual([]);
    store.deleteMeeting(id);
  });

  it("keeps the header to the title, search and Record now", async () => {
    const id = store.addMeeting(
      { title: "Header check", day: "2026-12-29", kind: "other" },
      { seconds: 60, voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Header words only here." }] },
    );
    const out = await render();
    const head = out.slice(0, out.indexOf("<section"));
    expect(head).toContain("Record now");
    expect(head).toContain('type="search"');
    expect(head).not.toContain("New meeting");
    expect(out.indexOf("New meeting")).toBeGreaterThan(out.lastIndexOf("<section"));
    store.deleteMeeting(id);
  });

  it("shows hits instead of the list, each linking to its line", async () => {
    const out = await render({ q: "zqword" });
    expect(out).toContain("3 moments found");
    expect(out).toMatch(/href="\/meetings\/\d+#l1"/);
    expect(out).not.toContain("<details");
    expect(await render({ q: "nothinglikethis" })).toContain("Nothing said matches. Try a tool or a name.");
  });

  it("draws a Hebrew hit's speaker and words in one right-to-left column", async () => {
    env.lang = "he";
    const id = store.addMeeting(
      { title: "פגישה לבדיקה", day: "2026-12-20", kind: "other" },
      { seconds: 60, voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "נבדוק את המערכת zqhe עד יום חמישי." }] },
    );
    const out = await render({ q: "zqhe" });
    expect(out).toMatch(/<span dir="rtl" class="min-w-0 flex-1 text-start[^"]*"><span class="block text-sm text-dim">/);
    expect(out).not.toMatch(/<span dir="rtl" class="line-clamp-3/);
    store.deleteMeeting(id);
    env.lang = "en";
  });

  it("has no English interface words in Hebrew", async () => {
    env.lang = "he";
    let out = await render();
    // Titles, and the words of points, stay as they were written.
    for (const m of store.libraryRows()) out = out.replaceAll(m.title, "");
    for (const p of store.listAllPoints()) out = out.replaceAll(p.text, "");
    const text = out.replace(/<[^>]*>/g, " ").replace(/Troop/g, "");
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
  });

  it("leaves the direction of the meetings screen to the page's language", async () => {
    const { MainFrame } = await import("@/components/main-frame");
    const frame = () => renderToStaticMarkup(createElement(MainFrame, null, "x"));
    expect(frame()).not.toContain('dir="ltr"');
    env.path = "/team/manage";
    expect(frame()).toContain('dir="ltr"');
    env.path = "/meetings";
  });
});

describe("the next meeting", () => {
  const events = [
    { id: "a", title: "All day", allDay: true, time: "" },
    { id: "b", title: "Past", allDay: false, time: "09:00" },
    { id: "c", title: "Design", allDay: false, time: "14:30", people: ["Noa"] },
  ];

  it("is today's first timed event still to come", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 29, 13, 48));
    env.events.mockResolvedValue(events);
    expect(await calendar.nextMeeting()).toMatchObject({ title: "Design", minutes: 42, people: ["Noa"] });
    expect(await render()).toContain("In 42 minutes");
  });

  it("is none on sample data, with no later event, or on an error", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 29, 15, 0));
    env.events.mockResolvedValue(events);
    expect(await calendar.nextMeeting()).toBeNull();
    env.events.mockRejectedValue(new Error("not connected"));
    expect(await calendar.nextMeeting()).toBeNull();
    db.setMode("demo");
    env.events.mockClear();
    expect(await calendar.nextMeeting()).toBeNull();
    expect(env.events).not.toHaveBeenCalled();
    db.setMode("live");
  });

  it("records once at the start with the event's title, and a second press cancels", async () => {
    const { armed, toggle } = await import("@/app/meetings/auto-record");
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 29, 14, 0));
    env.record.mockResolvedValue(5);
    const event = { day: "2026-12-29", time: "14:30", title: "Design" };
    toggle(event, "Meeting");
    toggle(event, "Meeting");
    expect(armed().key).toBe("");
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(env.record).not.toHaveBeenCalled();

    vi.setSystemTime(new Date(2026, 11, 29, 14, 0));
    toggle(event, "Meeting");
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(env.record).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(env.record).toHaveBeenCalledTimes(1);
    expect(env.record).toHaveBeenCalledWith({ title: "Design", day: "2026-12-29", kind: "other", withId: null }, 0);
  });

  it("keeps the cancel button when the armed event leaves the calendar", async () => {
    const { armed, toggle } = await import("@/app/meetings/auto-record");
    const { NextCard } = await import("@/app/meetings/next-meeting");
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 29, 14, 0));
    const event = { day: "2026-12-29", time: "14:30", title: "Design" };
    toggle(event, "Meeting");
    expect(armed().event).toEqual(event);
    const card = () =>
      renderToStaticMarkup(
        createElement(strings.StringsProvider, { lang: "en" }, createElement(NextCard, { next: null, carry: null })),
      );
    // The calendar now shows nothing at all: the armed event still has its button, pressed.
    expect(card()).toContain("<bdi>Design</bdi>");
    expect(card()).toMatch(/aria-pressed="true"[^>]*>Will record at 14:30</);
    toggle(event, "Meeting");
    expect(armed().event).toBeNull();
    expect(card()).toBe("");
  });
});
