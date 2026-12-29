import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dayText } from "@/app/flow/shared";
import { ReviewPanel } from "@/components/reviews";
import { StringsProvider } from "@/components/strings";
import type { ReviewPeriods } from "@/lib/reviews";
import type { Issue, ReviewTotals } from "@/lib/types";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en" as "en" | "he" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/people/1",
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-person-v2-"));
let db: typeof import("@/lib/db");
let brief: typeof import("@/lib/brief");
let actions: typeof import("@/app/people/[id]/actions");
let Page: typeof import("@/app/people/[id]/page").default;
let ana: number;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

function issue(key: string, over: Partial<Issue> = {}): Issue {
  return {
    key,
    summary: "Thing",
    type: "Story",
    status: "In Progress",
    statusCategory: "doing",
    assigneeId: "j1",
    points: null,
    estimate: 1,
    createdAt: "2026-01-02T10:00:00.000Z",
    resolvedAt: null,
    sprintId: null,
    url: "",
    ...over,
  };
}

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  brief = await import("@/lib/brief");
  actions = await import("@/app/people/[id]/actions");
  Page = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
  db.saveJira({ issues: [issue("WEB-1")], transitions: [], sprints: [], users: [], historyDays: 90 });
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

// The layout wraps every page in StringsProvider; the client notes form reads its words from there.
const page = async () =>
  renderToStaticMarkup(
    createElement(
      StringsProvider,
      { lang: env.lang },
      await Page({ params: Promise.resolve({ id: String(ana) }), searchParams: Promise.resolve({}) }),
    ),
  );

/** Every text leaf of a words object, with its key path. Functions are not text. */
const leaves = (o: Record<string, unknown>, path = ""): [string, unknown][] =>
  Object.entries(o).flatMap(([k, v]) =>
    typeof v === "function"
      ? []
      : typeof v === "object" && v !== null
        ? leaves(v as Record<string, unknown>, `${path}${k}.`)
        : [[`${path}${k}`, v]],
  );

describe("person page in the v2 look", () => {
  it("has the same key tree in English and Hebrew, functions counted as keys", () => {
    const keys = (o: Record<string, unknown>): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === "object" && v !== null ? keys(v as Record<string, unknown>).map((p) => `${k}.${p}`) : [k],
      );
    expect(keys(he.person).sort()).toEqual(keys(en.person).sort());
  });

  it("gives every English and Hebrew word a non-empty text", () => {
    for (const words of [en.person, he.person]) {
      for (const [key, value] of leaves(words as Record<string, unknown>)) {
        expect(typeof value === "string" && value.trim().length > 0, key).toBe(true);
      }
    }
  });

  it("writes the Hebrew refusal in Hebrew letters", () => {
    expect(he.person.err.noteLength).toMatch(/[\u0590-\u05FF]/);
  });

  it("refuses a note of 1001 characters or only spaces with a code, and saves a normal one", async () => {
    expect(await actions.createNote(ana, "x".repeat(1001), "live")).toEqual({ ok: false, message: "noteLength" });
    expect(await actions.createNote(ana, "    ", "live")).toEqual({ ok: false, message: "noteLength" });
    expect(await actions.createNote(ana, "Ask about the release", "live")).toEqual({ ok: true, message: "" });
    expect(db.listNotes(ana).map((n) => n.text)).toContain("Ask about the release");
  });

  it("talking points: Hebrew in Hebrew, and the same English when no language is given", () => {
    // A presence mark 4 months back, and no vacation since: the 90-day point applies.
    db.setPresence([{ memberId: ana, day: "2025-09-01" }], "office");
    const s = db.loadSnapshot();
    const hebrew = brief.talkingPoints(s, ana, NOW, he);
    expect(hebrew.map((p) => p.text)).toContain(he.person.talk.vacation);
    expect(hebrew.map((p) => p.text).join(" ")).toMatch(/[\u0590-\u05FF]/);

    const english = brief.talkingPoints(s, ana, NOW, en);
    expect(english.map((p) => p.text)).toContain(
      "No vacation in the last 90 days, and none booked. Do they need a break?",
    );
    expect(brief.talkingPoints(s, ana, NOW)).toEqual(english);
    db.setPresence([{ memberId: ana, day: "2025-09-01" }], null);
  });

  it("shows 1:1 notes first, before Time taken, in both languages", async () => {
    env.lang = "en";
    let html = await page();
    expect(html.indexOf(en.person.notes.title)).toBeGreaterThan(-1);
    expect(html.indexOf(en.person.notes.title)).toBeLessThan(html.indexOf(en.person.sections.timeTaken));

    env.lang = "he";
    html = await page();
    expect(html.indexOf(he.person.notes.title)).toBeGreaterThan(-1);
    expect(html.indexOf(he.person.notes.title)).toBeLessThan(html.indexOf(he.person.sections.timeTaken));
    env.lang = "en";
  });

  it("in Hebrew: the Hebrew labels, and none of the English ones", async () => {
    env.lang = "he";
    const html = await page();
    expect(html).toContain(he.person.actions.allStats);
    expect(html).toContain(he.person.notes.placeholder);
    for (const english of [en.person.notes.title, en.person.sections.timeTaken, en.person.actions.allStats]) {
      expect(html).not.toContain(english);
    }
    env.lang = "en";
  });

  it("Add is disabled while the New note field is empty", async () => {
    env.lang = "en";
    const html = await page();
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Add<\/button>/);
  });

  it("in Hebrew: the page's own words and dates, none of the English ones", async () => {
    env.lang = "he";
    const html = await page();
    for (const english of ["Time taken", "Output", "Presence", "In progress now", "Team median", "Whole team", "Jan"]) {
      expect(html, english).not.toContain(english);
    }
    expect(html).toContain(he.person.sections.timeTaken);
    expect(html).toContain(he.person.actions.wholeTeam);
    env.lang = "en";
  });
});

describe("the GitHub review panel in Hebrew", () => {
  it("shows its words in the page's language, with no English labels left", () => {
    const totals = {
      reviewsGiven: 3,
      response: { n: 2, median: 5, p85: 8 },
      commentsGiven: 4,
      commentsReceived: 1,
      unanswered: 0,
      closed: 2,
      hours: { reviewer: 30, author: 20, checks: 4 },
      checksKnown: 2,
      rounds: 1,
      pullsWithChanges: 1,
    } as unknown as ReviewTotals;
    const period = {
      sprint: null,
      start: "2026-01-01",
      end: "2026-01-07",
      before: { start: "2025-12-02", end: "2025-12-31", sprint: null },
      comparable: true,
      partial: false,
    } as ReviewPeriods;
    const html = renderToStaticMarkup(
      createElement(ReviewPanel, {
        now: totals,
        before: null,
        period,
        t: he.person.review,
        src: he.source,
        locale: "he-IL",
        day: (n: number | null) => dayText(n, he.delivery),
      }),
    );
    expect(html).toContain(he.person.review.title);
    expect(html).toContain(he.person.review.reviewsGiven);
    expect(html).toMatch(/[\u0590-\u05FF]/);
    for (const english of [
      "Reviews given",
      "Time to close",
      "Response time",
      "How this is measured",
      "Working time",
      "Too few",
      "Last 30 days",
      "Waiting for reviewer",
      " days",
    ]) {
      expect(html, english).not.toContain(english);
    }
  });
});
