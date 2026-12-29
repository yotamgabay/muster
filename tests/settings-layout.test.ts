import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/settings",
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-settings-layout-"));
let db: typeof import("@/lib/db");
let check: typeof import("@/app/settings/check");
let store: typeof import("@/lib/meetings/store");
let SettingsPage: typeof import("@/app/settings/page").default;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  check = await import("@/app/settings/check");
  store = await import("@/lib/meetings/store");
  SettingsPage = (await import("@/app/settings/page")).default;
  db.setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The whole Settings page as markup, hidden panes included. */
const page = async () => renderToStaticMarkup(await SettingsPage()).replace(/<!-- -->/g, "");

/** The rows of the list, in page order, as their text: the title, then the status. */
const rows = (html: string) =>
  [...(/<section[\s\S]*?<\/section>/.exec(html)?.[0] ?? "").matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) =>
    [...(m[1] ?? "").matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((s) => s[1]),
  );

describe("Settings: the list", () => {
  it("shows Not connected on an empty setup", async () => {
    expect(rows(await page()).slice(0, 5)).toEqual([
      ["Jira", "Not connected"],
      ["GitHub", "Not connected"],
      ["Language model", "Not connected"],
      ["Google Calendar", "Not connected"],
      ["Knowledge", "Not connected"],
    ]);
  });

  it("shows Sync failed for a connected source whose last sync failed, in the warn colour", async () => {
    db.saveSettings({ githubRepos: ["o/r"], githubAuth: "cli" });
    db.recordSync("github", false, "Bad token");
    const html = await page();
    expect(rows(html)[1]).toEqual(["GitHub", "Sync failed"]);
    expect(html).toContain('<span class="text-sm text-accent">Sync failed</span>');
    db.recordSync("github", true, "42 pull requests");
    expect(rows(await page())[1]).toEqual(["GitHub", "Connected"]);
    db.saveSettings({ githubRepos: [], githubAuth: "token" });
  });

  it("shows Check failed after a check that could not reach the saved server", async () => {
    db.saveSettings({ llmUrl: "http://127.0.0.1:1" });
    await check.checkLlm();
    expect(rows(await page())[2]).toEqual(["Language model", "Check failed"]);
    db.saveSettings({ llmUrl: "" });
  });

  it("shows Sign-in expired after Google ended a sign-in", async () => {
    db.saveSettings({ googleClientId: "1.apps.googleusercontent.com", googleExpired: true }, "live");
    expect(rows(await page())[3]).toEqual(["Google Calendar", "Sign-in expired"]);
    db.saveSettings({ googleClientId: "", googleExpired: false }, "live");
  });
});

describe("Settings: the panes", () => {
  it("has no Shlomi panel and no Shlomi switch", async () => {
    const html = await page();
    expect(html).not.toContain("Shlomi is awake");
    expect(html).not.toContain("Shlomi (");
  });

  it("keeps every control, with the option labels", async () => {
    const html = await page();
    for (const text of [
      "Sample team",
      "My own data",
      "Transcript:",
      "Fast",
      "Accurate (10× slower)",
      ">Words<",
      ">Write<",
      "While recording",
      "After recording",
      "Team words:",
      "Jira tasks",
      "Your name:",
      "Guests:",
      "Remembered voices:",
      "Working week:",
      "Holidays:",
      "Add holiday",
      "History window:",
      "Estimate field:",
      "Workflow stages:",
      "Show Hebrew holidays (Israel)",
    ]) {
      expect(html, text).toContain(text);
    }
    for (const name of [
      "how",
      "title",
      "body",
      "project",
      "type",
      "lang",
      "historyDays",
      "hebrewHolidays",
      "day",
      "heard",
    ]) {
      expect(html, name).toContain(`name="${name}"`);
    }
  });

  it("puts no card shadow on any pane, apart from popovers and dialogs", async () => {
    const html = (await page())
      .replace(/<dialog[\s\S]*?<\/dialog>/g, "")
      .replace(/<span[^>]*popover="auto"[\s\S]*?<\/span>/g, "");
    expect(html).not.toContain("shadow-card");
  });
});

/**
 * The Meetings pane as markup: from its first section to the Workflow pane. The first "Transcript:" is the text of
 * the first summary, so the window starts at the <details> that holds it, not at the text.
 */
const meetings = (html: string) =>
  html.slice(html.lastIndexOf("<details", html.indexOf("Transcript:")), html.indexOf('data-item="workflow"'));
/** The text of each summary row in the Meetings pane, in page order. */
const summaries = (html: string) =>
  [...meetings(html).matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/g)].map((m) => (m[1] ?? "").replace(/<[^>]+>/g, ""));
/** Each form that holds the team word inputs: the rows, then the add form. */
const wordForms = (html: string) =>
  [...html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).filter((f) => f.includes('name="heard"'));

describe("Settings: the Meetings pane", () => {
  it("is six collapsed sections, in order, each with its current value", async () => {
    const html = await page();
    expect(summaries(html)).toEqual([
      "Transcript: Fast, while recording",
      "Team words: 0",
      "Jira tasks",
      "Your name: none",
      "Guests: 0",
      "Remembered voices: 0",
    ]);
    expect(meetings(html)).not.toMatch(/<details[^>]*\sopen[\s=>]/);
  });

  it("has no heading inside the sections, so no summary title repeats in its body", async () => {
    expect(meetings(await page())).not.toMatch(/<h[1-6][\s>]/);
  });

  it("shows the saved model, timing and team word count in the summary rows", async () => {
    db.saveSettings({ wordsModel: "accurate", liveWords: "after" });
    store.saveTeamWord(null, "sprynt", "sprint");
    const heads = summaries(await page());
    expect(heads).toContain("Transcript: Accurate, after recording");
    expect(heads).toContain("Team words: 1");
  });

  it("lays the team word forms out in three columns, with no mt-4 on their buttons", async () => {
    const forms = wordForms(await page());
    expect(forms).toHaveLength(2);
    for (const form of forms) {
      expect(form).toContain("grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]");
      expect(form).not.toContain("sm:grid-cols-2");
      const button = form.match(/<button[^>]*class="([^"]*)"[^>]*>(Save|Add)<\/button>/);
      expect(button?.[1]).toContain("min-h-11");
      expect(button?.[1]).not.toContain("mt-4");
    }
  });

  it("keeps the add form first in a div, with zero words and with one word", async () => {
    /** The opening tag of the element the add form sits in, if the form is its first child. */
    const addFormParent = (html: string) => {
      const form = wordForms(html).at(-1) ?? "";
      return /<div[^>]*>$/.exec(html.slice(0, html.indexOf(form)))?.[0] ?? null;
    };
    for (const w of store.listTeamWords()) store.removeTeamWord(w.id);
    const none = addFormParent(await page());
    store.saveTeamWord(null, "sprynt", "sprint");
    const one = addFormParent(await page());
    expect(none).not.toBeNull();
    expect(one).not.toBeNull();
    expect(none).toBe("<div>");
    expect(one).toMatch(/^<div[ >]/);
  });
});
