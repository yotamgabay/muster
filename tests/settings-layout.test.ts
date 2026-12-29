import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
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

/** The whole Settings page as markup, hidden tab panels included. */
const page = () => renderToStaticMarkup(SettingsPage()).replace(/<!-- -->/g, "");

/**
 * The connection rows, in page order, each cut where its dialog starts: what the row shows before its form.
 * The Google form has list items of its own, so a row is not cut at the first closing list item.
 */
const rows = (html: string) =>
  html
    .split("<li ")
    .slice(1)
    .filter((s) => s.includes("scroll-mt-8"))
    .map((s) => s.slice(0, s.indexOf("<dialog")));

const NAMES = ["Jira", "GitHub", "LiteLLM", "Google Calendar", "Brain"];

describe("Settings: the Connections list", () => {
  it("is one list of five rows, in order, each with an icon, its name and one button before its dialog", () => {
    const html = page();
    expect(html).toContain('<ul class="divide-y divide-line rounded-[10px] border border-line bg-panel">');
    const found = rows(html);
    expect(found).toHaveLength(5);
    for (const [i, head] of found.entries()) {
      const name = NAMES[i] ?? "";
      expect(head).toContain("<svg");
      expect(head).toContain(`<span class="font-semibold">${name}</span>`);
      expect(head.match(/<button/g)).toHaveLength(1);
      expect(head).not.toContain("<section");
      expect(head.indexOf("<button")).toBeGreaterThan(head.indexOf(name));
    }
    expect(html.match(/<dialog/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it("shows Not connected with Set up on an empty setup, and no sync text for LiteLLM", () => {
    const [jira, github, llm, google] = rows(page());
    expect(jira).toContain("Not connected");
    expect(jira).not.toContain("Not synced yet.");
    expect(jira).toContain('aria-label="Set up Jira"');
    expect(github).toContain('aria-label="Set up GitHub"');
    expect(llm).toContain('aria-label="Set up LiteLLM"');
    expect(llm).not.toContain("Last sync");
    expect(llm).not.toContain("Not synced yet.");
    expect(google).toContain('aria-label="Set up Google Calendar"');
  });

  it("shows the last sync time, and ': failed.' for a failed sync", () => {
    db.recordSync("jira", false, "Bad token");
    db.recordSync("github", true, "42 pull requests");
    const [jira, github] = rows(page());
    expect(jira).toContain("Last sync ");
    expect(jira).toContain(": failed.");
    expect(jira).toContain("text-accent");
    expect(github).toContain("Last sync ");
    expect(github).not.toContain("failed.");
  });

  it("shows Check failed on LiteLLM after a check that could not reach the saved server", async () => {
    db.saveSettings({ llmUrl: "http://127.0.0.1:1" });
    await check.checkLlm();
    const [, , llm] = rows(page());
    expect(llm).not.toContain("Connected");
    expect(llm).toContain("Check failed");
    db.saveSettings({ llmUrl: "" });
  });
});

describe("Settings: the tabs", () => {
  it("has no Shlomi panel and no Shlomi switch", () => {
    const html = page();
    expect(html).not.toContain("Shlomi is awake");
    expect(html).not.toContain("Shlomi (");
  });

  it("keeps every control, with the new option labels", () => {
    const html = page();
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

  it("puts no card shadow on any tab, apart from popovers and dialogs", () => {
    const html = page()
      .replace(/<dialog[\s\S]*?<\/dialog>/g, "")
      .replace(/<span[^>]*popover="auto"[\s\S]*?<\/span>/g, "");
    expect(html).not.toContain("shadow-card");
  });
});

/**
 * The Meetings tab as markup: from its first section to the Workflow tab. The first "Transcript:" is the text of
 * the first summary, so the window starts at the <details> that holds it, not at the text.
 */
const meetings = (html: string) =>
  html.slice(html.lastIndexOf("<details", html.indexOf("Transcript:")), html.indexOf("Workflow stages:"));
/** The text of each summary row in the Meetings tab, in page order. */
const summaries = (html: string) =>
  [...meetings(html).matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/g)].map((m) => (m[1] ?? "").replace(/<[^>]+>/g, ""));
/** Each form that holds the team word inputs: the rows, then the add form. */
const wordForms = (html: string) =>
  [...html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).filter((f) => f.includes('name="heard"'));

describe("Settings: the Meetings tab", () => {
  it("is six collapsed sections, in order, each with its current value", () => {
    const html = page();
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

  it("has no heading inside the tab, so no summary title repeats in its body", () => {
    expect(meetings(page())).not.toMatch(/<h[1-6][\s>]/);
  });

  it("shows the saved model, timing and team word count in the summary rows", () => {
    db.saveSettings({ wordsModel: "accurate", liveWords: "after" });
    store.saveTeamWord(null, "sprynt", "sprint");
    const heads = summaries(page());
    expect(heads).toContain("Transcript: Accurate, after recording");
    expect(heads).toContain("Team words: 1");
  });

  it("lays the team word forms out in three columns, with no mt-4 on their buttons", () => {
    const forms = wordForms(page());
    expect(forms).toHaveLength(2);
    for (const form of forms) {
      expect(form).toContain("grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]");
      expect(form).not.toContain("sm:grid-cols-2");
      const button = form.match(/<button[^>]*class="([^"]*)"[^>]*>(Save|Add)<\/button>/);
      expect(button?.[1]).toContain("min-h-10");
      expect(button?.[1]).not.toContain("mt-4");
    }
  });

  it("keeps the add form first in a div, with zero words and with one word", () => {
    /** The opening tag of the element the add form sits in, if the form is its first child. */
    const addFormParent = (html: string) => {
      const form = wordForms(html).at(-1) ?? "";
      return /<div[^>]*>$/.exec(html.slice(0, html.indexOf(form)))?.[0] ?? null;
    };
    for (const w of store.listTeamWords()) store.removeTeamWord(w.id);
    const none = addFormParent(page());
    store.saveTeamWord(null, "sprynt", "sprint");
    const one = addFormParent(page());
    expect(none).not.toBeNull();
    expect(one).not.toBeNull();
    expect(none).toMatch(/^<div[ >]/);
    expect(one).toMatch(/^<div[ >]/);
  });
});

describe("Settings: the Connections icons", () => {
  it("gives the Jira and GitHub marks the same 16px box, with no negative margin", () => {
    const [jira, github] = rows(page());
    for (const row of [jira, github]) {
      expect(row).toContain('class="pointer-events-none flex size-4 shrink-0 items-center');
      expect(row).not.toContain("-ms-1");
    }
  });
});
