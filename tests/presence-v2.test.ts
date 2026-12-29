import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StringsProvider } from "@/components/strings";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en", path: "/presence" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  redirect: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => env.path,
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-presence-v2-"));
let db: typeof import("@/lib/db");
let PresencePage: typeof import("@/app/presence/page").default;
let actions: typeof import("@/app/presence/actions");
let Totals: typeof import("@/app/presence/totals").Totals;
let metrics: typeof import("@/lib/metrics");
let dates: typeof import("@/lib/dates");
let cells: typeof import("@/app/presence/cells");
let ana: number;
let ben: number;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);
const DAY = "2026-01-07";
/** Words that may stay in English on the Hebrew page: member names and the product name. */
const ALLOWED = /\b(Ana|Ben|Cara|Troop|troop)\b/g;

// The layout provides the words to client components, so the test provides them too.
const render = async () =>
  renderToStaticMarkup(
    createElement(
      StringsProvider,
      { lang: env.lang as "en" | "he" } as Parameters<typeof StringsProvider>[0],
      await PresencePage({ searchParams: Promise.resolve({}) }),
    ),
  ).replace(/<!-- -->/g, "");
/** The page's visible words, without tags and attributes. */
const words = (html: string) => html.replace(/<[^>]*>/g, " ");
const longDay = (locale: string) => dates.formatDay(DAY, { weekday: "long", day: "numeric", month: "long" }, locale);

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  actions = await import("@/app/presence/actions");
  PresencePage = (await import("@/app/presence/page")).default;
  Totals = (await import("@/app/presence/totals")).Totals;
  metrics = await import("@/lib/metrics");
  dates = await import("@/lib/dates");
  cells = await import("@/app/presence/cells");
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const member = (name: string) =>
    db.saveMember({
      name,
      role: "Dev",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
  ana = member("Ana");
  ben = member("Ben");
  member("Cara");
});
beforeEach(() => {
  env.lang = "en";
  env.path = "/presence";
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe("the Presence page", () => {
  it("is in Hebrew, right to left, with the Hebrew cookie, and in English without it", async () => {
    const { MainFrame } = await import("@/components/main-frame");
    const frame = () => renderToStaticMarkup(createElement(MainFrame, null, "x"));
    env.lang = "he";
    expect(frame()).not.toContain('dir="ltr"');
    expect(frame()).not.toContain('lang="en"');
    env.lang = "en";
    expect(frame()).not.toContain('dir="ltr"');
    // Other pages keep the left-to-right frame until they are rebuilt.
    env.path = "/team/manage";
    expect(frame()).toContain('dir="ltr"');
    env.path = "/presence";
  });

  it("keeps every feature in English", async () => {
    const html = await render();
    for (const words of [
      "Previous",
      "Today",
      "Next",
      "Totals per person",
      "Book time off",
      "Mark everyone in the office today",
    ])
      expect(html).toContain(words);
    for (const words of ["Office", "Remote", "Vacation", "Sick", "Other leave", "Clear", "Roll call", "Person"])
      expect(html).toContain(words);
    expect(html).toContain("Book days");
    expect(html).toContain(`aria-label="Roll call"`);
    expect(html).toContain('aria-keyshortcuts="O R V S L Backspace Delete"');
    expect(html).toContain('aria-label="Month"');
    expect(html).toContain('aria-label="Team views"');
  });

  it("names the cells in both languages: name, day and status", async () => {
    const english = await render();
    expect(english).toContain(`aria-label="Ana, ${longDay("en-GB")}: not marked"`);
    env.lang = "he";
    const hebrew = await render();
    expect(hebrew).toContain(`aria-label="Ana, ${longDay("he-IL")}: ${he.notMarked.toLowerCase()}"`);
  });

  it("uses the Hebrew month name in Hebrew", async () => {
    env.lang = "he";
    const html = await render();
    const month = dates.formatDay(DAY, { month: "long", year: "numeric" }, "he-IL");
    expect(html).toContain(month);
    expect(html).not.toContain(dates.formatDay(DAY, { month: "long", year: "numeric" }, "en-GB"));
    // The Team views group is named in Hebrew too, not only its tabs.
    expect(html).toContain(`aria-label="${he.presencePage.tabsLabel}"`);
    expect(html).not.toContain('aria-label="Team views"');
  });

  it("has no English words of three letters or more in Hebrew, and keeps the Hebrew words", async () => {
    env.lang = "he";
    const html = await render();
    for (const text of [
      he.presencePage.previous,
      he.presencePage.today,
      he.presencePage.next,
      he.presencePage.totals,
      he.presencePage.book,
      he.presencePage.markEveryone,
      he.presence.office,
      he.presence.vacation,
      he.presencePage.bookDays,
    ])
      expect(html).toContain(text);
    const text = words(html).replace(ALLOWED, "");
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
  });

  it("shows the empty state, and its link, in both languages when no one is active", async () => {
    const people = db.listMembers();
    for (const m of people) db.saveMember({ ...m, active: false });
    try {
      const english = await render();
      expect(english).toContain("No one to mark yet");
      expect(english).toContain('href="/team/manage"');
      expect(english).toContain("Add your people");
      env.lang = "he";
      const hebrew = await render();
      expect(hebrew).toContain(he.presencePage.emptyTitle);
      expect(hebrew).toContain(he.presencePage.addPeople);
      expect(hebrew).toContain('href="/team/manage"');
    } finally {
      for (const m of people) db.saveMember(m);
    }
  });

  it("lists every active member in the totals with five counts and the unmarked count", () => {
    const members = [
      { id: ana, name: "Ana" },
      { id: ben, name: "Ben" },
    ];
    const day = {
      day: DAY,
      num: 7,
      initial: "W",
      long: "Wednesday 7 January",
      working: true,
      holiday: null,
      label: null,
      today: true,
    };
    const year = metrics.presenceCounts(db.loadSnapshot(), dates.addDays(DAY, -364), DAY);
    const html = renderToStaticMarkup(
      createElement(Totals, {
        month: "January 2026",
        days: [day],
        members,
        cells: { [cells.keyOf(ana, DAY)]: "office" },
        year,
        today: DAY,
        words: he.presencePage,
        presence: he.presence,
      }),
    );
    for (const m of members) expect(html).toContain(`<bdi>${m.name}</bdi>`);
    // Per person: six counts for the month, then five for the last 12 months.
    expect(html.split("<dt").length - 1).toBe(members.length * 11);
    expect(html).toContain(he.presencePage.unmarked);
  });

  it("uses tokens only in the presence screens, with no new colour", () => {
    const dirPath = join(process.cwd(), "src/app/presence");
    for (const file of readdirSync(dirPath).filter((f) => f.endsWith(".tsx"))) {
      expect(readFileSync(join(dirPath, file), "utf8")).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
});

describe("the presence actions", () => {
  it("returns a code for each refusal, and each code has a Hebrew and an English text", async () => {
    const codes = {
      "unknown-status": await actions.paint([{ memberId: ana, day: DAY }], "nope" as never, "live"),
      stale: await actions.paint([{ memberId: ana, day: DAY }], "office", "other"),
      "too-many-cells": await actions.paint([], "office", "live"),
      "missing-day": await actions.paint([{ memberId: 999, day: DAY }], "office", "live"),
      "pick-person": await actions.bookRange(999, DAY, DAY, "office", "live"),
      "enter-dates": await actions.bookRange(ana, "", "", "office", "live"),
      "range-backwards": await actions.bookRange(ana, "2026-01-10", DAY, "office", "live"),
      "range-too-long": await actions.bookRange(ana, "2026-01-01", "2028-01-01", "office", "live"),
    };
    for (const [code, result] of Object.entries(codes)) {
      expect(result, code).toEqual({ ok: false, error: code });
      expect(he.presencePage.errors[code as keyof typeof he.presencePage.errors]).toBeTruthy();
      expect(he.presencePage.errors[code as keyof typeof he.presencePage.errors].replace(ALLOWED, "")).not.toMatch(
        /[A-Za-z]{3,}/,
      );
    }
  });

  it("shows the localized stale message", async () => {
    const stale = await actions.paint([{ memberId: ana, day: DAY }], "office", "other");
    expect(stale.ok).toBe(false);
    expect(he.presencePage.notSaved(he.presencePage.errors.stale)).toContain(he.presencePage.errors.stale);
    expect(he.presencePage.notSaved(he.presencePage.errors.stale)).toMatch(/^לא נשמר\./);
  });
});
