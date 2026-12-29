import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en", search: "" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/settings",
  useSearchParams: () => new URLSearchParams(env.search),
}));

const dir = mkdtempSync(join(tmpdir(), "troop-settings-v2-"));
let db: typeof import("@/lib/db");
let actions: typeof import("@/app/settings/actions");
let SettingsPage: typeof import("@/app/settings/page").default;
let MainFrame: typeof import("@/components/main-frame").MainFrame;
let StringsProvider: typeof import("@/components/strings").StringsProvider;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  actions = await import("@/app/settings/actions");
  SettingsPage = (await import("@/app/settings/page")).default;
  MainFrame = (await import("@/components/main-frame")).MainFrame;
  StringsProvider = (await import("@/components/strings")).StringsProvider;
});
beforeEach(() => {
  env.lang = "en";
  env.search = "";
  db.setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The page as the layout shows it, with the words of the chosen language on the client too. */
const page = async () =>
  renderToStaticMarkup(
    createElement(StringsProvider, { lang: env.lang === "he" ? "he" : "en" }, await SettingsPage()),
  ).replace(/<!-- -->/g, "");

/** Fixed sentences that stay in English, with the reason: the update check's own failure text, which the Updates block shows as written. */
const NOT_TRANSLATED = ["Could not check for updates. Check the internet connection, then try again."];

const IDS = ["jira", "github", "llm", "google", "brain", "meetings", "workflow", "data"] as const;
/** One item's pane, without the forms in its dialog. */
const pane = (html: string, id: (typeof IDS)[number]) => {
  const start = html.indexOf(`data-item="${id}"`);
  const next = IDS[IDS.indexOf(id) + 1];
  const end = next ? html.indexOf(`data-item="${next}"`) : html.length;
  return html.slice(start, end).replace(/<dialog[\s\S]*?<\/dialog>/g, "");
};
const hidden = (html: string, id: string) => new RegExp(`data-item="${id}" hidden=""`).test(html);
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);
const list = (html: string) => /<section[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";

const connect = () => {
  db.saveSettings({
    jiraSite: "x.atlassian.net",
    jiraEmail: "a@b.co",
    jiraProjects: ["TRP"],
    githubRepos: ["o/r"],
    githubAuth: "cli",
  });
  db.setSecret("jiraToken", "token");
};

describe("Settings v2", () => {
  it("is a 372px list in the agreed order, with no tabs, and follows the page's direction", async () => {
    const html = await page();
    expect(html).toContain("w-[372px]");
    expect(html).not.toContain('role="tablist"');
    const titles = [...list(html).matchAll(/<span class="font-medium leading-\[1.35\]">([^<]+)</g)].map((m) => m[1]);
    expect(titles).toEqual(IDS.map((id) => en.settings.names[id]));
    expect(list(html).indexOf("border-t")).toBeLessThan(list(html).indexOf(">Meetings<"));
    expect(list(html).indexOf("border-t")).toBeGreaterThan(list(html).indexOf(">Knowledge<"));
    expect(renderToStaticMarkup(createElement(MainFrame, null, "x"))).not.toContain('dir="ltr"');
  });

  it("shows each connection's name, summary and a Connect button when nothing is set up", async () => {
    const html = await page();
    for (const id of ["jira", "github", "llm", "google", "brain"] as const) {
      const p = pane(html, id);
      expect(p).toContain(`>${en.settings.names[id]}</h1>`);
      expect(p).toContain(en.settings.summary[id]);
      expect(buttons(p)).toEqual(["Connect"]);
    }
  });

  it("shows Disconnect then Manage, and who it is, when connected", async () => {
    connect();
    db.recordSync("jira", true, "ok");
    const html = await page();
    for (const id of ["jira", "github"] as const) expect(buttons(pane(html, id))).toEqual(["Disconnect", "Manage"]);
    const ago = new Intl.RelativeTimeFormat("en", { numeric: "always" }).format(-0, "minute");
    expect(pane(html, "jira")).toContain(`Project TRP, synced ${ago}`);
    expect(pane(html, "github")).toContain("1 repository");
  });

  it("shows the design's Hebrew words", async () => {
    env.lang = "he";
    const html = await page();
    expect(list(html)).toContain("הגדרות");
    for (const word of ["מודל שפה", "ידע", "לא מחובר", "פגישות", "תהליך עבודה", "נתונים"])
      expect(list(html), word).toContain(word);
    for (const id of ["jira", "github", "llm", "google", "brain"] as const)
      expect(pane(html, id)).toContain(he.settings.summary[id]);
    expect(pane(html, "github")).toContain("מאגר אחד");
    expect(pane(html, "jira")).toContain("פרויקט TRP, סונכרן");
    expect(pane(html, "jira")).toContain("ניתוק");
    expect(pane(html, "llm")).toContain("חיבור");
  });

  it("has a Hebrew line for every fixed message the actions, checks and brain route can answer", () => {
    expect(Object.keys(en.settings.messages)).toEqual([]);
    for (const [english, hebrew] of Object.entries(he.settings.messages)) {
      expect(hebrew, english).toMatch(/[א-ת]/);
    }
    // Every plain English sentence in these files is read here, so a new fixed message cannot miss its Hebrew line.
    const sources = ["../src/app/settings/actions.ts", "../src/app/settings/check.ts", "../src/app/api/brain/route.ts"];
    const sentences = sources.flatMap((file) =>
      [...readFileSync(new URL(file, import.meta.url), "utf8").matchAll(/"([A-Z][^"\n]*[.…?])"/g)].map(
        (m) => m[1] ?? "",
      ),
    );
    const fixed = [...new Set(sentences)].filter((s) => !NOT_TRANSLATED.includes(s));
    expect(fixed.length).toBeGreaterThan(50);
    for (const message of fixed) expect(Object.hasOwn(he.settings.messages, message), message).toBe(true);
  });

  it("turns Knowledge off when GitHub is disconnected, since it needs that sign-in", async () => {
    connect();
    db.saveSettings({ githubHost: "github.com", brainRepo: "o/brain", brainHost: "github.com" });
    expect(list(await page())).toMatch(/>Knowledge<\/span><span[^>]*>Connected</);
    expect((await actions.disconnect("github")).ok).toBe(true);
    expect(list(await page())).toMatch(/>Knowledge<\/span><span[^>]*>Not connected</);
  });

  it("sets the headings and the status line the way the design does", async () => {
    const html = await page();
    expect(pane(html, "jira")).toContain("tracking-[-0.015em]");
    expect(pane(html, "meetings")).toContain("tracking-[-0.015em]");
    const statuses = [...html.matchAll(/<div role="status"[^>]*>/g)].map((m) => m[0]);
    expect(statuses.length).toBeGreaterThan(0);
    for (const tag of statuses) expect(tag).toContain('dir="auto"');
  });

  it("disconnects a synced source and keeps its repositories and site", async () => {
    connect();
    for (const source of ["jira", "github"] as const) {
      expect(db.connectedSources()).toContain(source);
      expect((await actions.disconnect(source)).ok).toBe(true);
      expect(db.connectedSources()).not.toContain(source);
    }
    expect(db.getSettings().jiraSite).toBe("x.atlassian.net");
    expect(db.getSettings().githubRepos).toEqual(["o/r"]);
    expect((await actions.disconnect("other")).ok).toBe(false);
    db.setMode("demo");
    expect((await actions.disconnect("jira")).ok).toBe(false);
  });

  it("opens the item the address names, Jira otherwise", async () => {
    for (const [search, open] of [
      ["", "jira"],
      ["item=data", "data"],
      ["tab=workflow", "workflow"],
      ["tab=connections", "jira"],
      ["item=llm&tab=workflow", "llm"],
      ["item=nope", "jira"],
    ] as const) {
      env.search = search;
      const html = await page();
      expect(
        IDS.filter((id) => !hidden(html, id)),
        search,
      ).toEqual([open]);
    }
  });

  it("offers only the switch on the sample team, with no connection forms", async () => {
    db.setMode("demo");
    const html = await page();
    for (const id of ["jira", "github", "llm", "google", "brain"] as const) {
      expect(buttons(pane(html, id))).toEqual(["Switch to my own data"]);
    }
    for (const id of ["jira-site", "github-repos", "llm-url", "google-client", "brain-repo"])
      expect(html).not.toContain(`id="${id}"`);
  });
});
