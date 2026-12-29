import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { StringsProvider } from "@/components/strings";
import { formatDay } from "@/lib/dates";
import { jiraDays } from "@/lib/metrics";
import type { Issue } from "@/lib/types";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en", path: "/flow" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => env.path,
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-delivery-v2-"));
let db: typeof import("@/lib/db");
let FlowPage: typeof import("@/app/flow/page").default;
let MainFrame: typeof import("@/components/main-frame").MainFrame;
let ana: number;
let ben: number;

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
  FlowPage = (await import("@/app/flow/page")).default;
  MainFrame = (await import("@/components/main-frame")).MainFrame;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  // Ana has work under way with a Jira account, Ben has none.
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
  ben = db.saveMember({
    name: "Ben",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: "ben",
    active: true,
  });
  db.saveJira({ issues: [issue("WEB-1")], transitions: [], sprints: [], users: [], historyDays: 90 });
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const cookieLang = (lang: "en" | "he") => {
  env.lang = lang;
};
// The layout provides the words to client components, so the test provides them too.
const page = async (days?: string) =>
  renderToStaticMarkup(
    createElement(
      StringsProvider,
      { lang: env.lang as "en" | "he" } as Parameters<typeof StringsProvider>[0],
      await FlowPage({ searchParams: Promise.resolve(days ? { days } : {}) }),
    ),
  );
const mainTag = (path: string) => {
  env.path = path;
  return renderToStaticMarkup(createElement(MainFrame, null, "x")).match(/<main[^>]*>/)?.[0] ?? "";
};
const keys = (o: Record<string, unknown>): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? keys(v as Record<string, unknown>).map((p) => `${k}.${p}`) : [k],
  );

describe("Delivery times in the v2 look", () => {
  it("does not force the main column left to right on /flow, and still does on /team/manage", () => {
    expect(mainTag("/flow")).not.toContain("dir=");
    expect(mainTag("/flow")).not.toContain("lang=");
    expect(mainTag("/team/manage")).toContain('dir="ltr"');
    env.path = "/flow";
  });

  it("in Hebrew: the Hebrew heading and tabs, and no English label from en.delivery or en.trends", async () => {
    cookieLang("he");
    const html = await page();
    expect(html).toMatch(new RegExp(`<h1[^>]*>${he.delivery.title}`));
    expect(html).toContain(he.team.delivery);
    expect(html).toContain(he.team.teamList);
    for (const english of [
      en.delivery.title,
      en.delivery.personHeading,
      en.delivery.recent,
      en.delivery.measure,
      en.delivery.reviewsLink,
      en.delivery.weekly.title,
      en.delivery.dev,
      en.delivery.review,
      en.delivery.total,
      en.trends.pace.tickets.title,
      en.trends.task.title,
      en.trends.review.title,
      en.trends.team,
    ]) {
      expect(html).not.toContain(english);
    }
    expect(mainTag("/flow")).not.toContain('dir="ltr"');
    cookieLang("en");
  });

  it("in Hebrew: every i mark on the page carries the Hebrew label, not the English one", async () => {
    cookieLang("he");
    const html = await page();
    expect(html).toContain(`aria-label="${he.delivery.measure}"`);
    expect(html).toContain(`aria-label="${he.delivery.weekly.measure}"`);
    expect(html).not.toContain(`aria-label="${en.delivery.measure}"`);
    expect(html).not.toContain(`aria-label="${en.trends.measure}"`);
    expect(html).not.toContain(`title="${en.trends.measure}"`);
    cookieLang("en");
  });

  it("in Hebrew and English: a finished ticket fills the table, the charts and the bars in the page's own words", async () => {
    db.saveJira({
      issues: [
        issue("WEB-1"),
        issue("WEB-2", {
          summary: "Shipped",
          status: "Done",
          statusCategory: "done",
          resolvedAt: "2026-01-06T10:00:00.000Z",
        }),
        // A second finished ticket: the trend charts need two readings to show a median.
        issue("WEB-3", {
          summary: "Also shipped",
          status: "Done",
          statusCategory: "done",
          resolvedAt: "2026-01-05T10:00:00.000Z",
        }),
      ],
      transitions: [
        { issueKey: "WEB-2", at: "2026-01-02T10:00:00.000Z", from: "To Do", to: "In Progress" },
        { issueKey: "WEB-2", at: "2026-01-05T10:00:00.000Z", from: "In Progress", to: "In Review" },
        { issueKey: "WEB-2", at: "2026-01-06T10:00:00.000Z", from: "In Review", to: "Done" },
        { issueKey: "WEB-3", at: "2026-01-02T10:00:00.000Z", from: "To Do", to: "In Progress" },
        { issueKey: "WEB-3", at: "2026-01-04T10:00:00.000Z", from: "In Progress", to: "In Review" },
        { issueKey: "WEB-3", at: "2026-01-05T10:00:00.000Z", from: "In Review", to: "Done" },
      ],
      sprints: [],
      users: [],
      historyDays: 90,
    });
    cookieLang("he");
    let html = await page();
    expect(html).toContain("WEB-2");
    expect(html).toContain(he.delivery.table.ticket);
    expect(html).toContain(he.delivery.weekly.title);
    expect(html).toContain(he.trends.review.title);
    expect(html).toContain(he.trends.readWeeksTo);
    expect(html).toContain(he.trends.medianOf(2));
    expect(html).toContain(he.delivery.measureRules[1]);
    expect(html).toContain(formatDay("2026-01-06", undefined, he.today.fresh.locale));
    expect(html).toContain('role="slider"');
    expect(html).toContain('role="img"');
    for (const english of [
      /Week of/,
      /weeks to/,
      /Four weeks/,
      /week by week/,
      /day by day/,
      /no reading/,
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/,
    ]) {
      expect(html).not.toMatch(english);
    }
    cookieLang("en");
    html = await page();
    expect(html).toContain(en.trends.readWeeksTo);
    expect(html).toContain(en.trends.medianOf(2));
    expect(html).toContain(en.delivery.measureRules[1]);
    expect(html).toContain("Week of");
    expect(html).toContain(formatDay("2026-01-06"));
    db.saveJira({ issues: [issue("WEB-1")], transitions: [], sprints: [], users: [], historyDays: 90 });
  });

  it("in English: keeps the labels the page has always had, under the Delivery times heading", async () => {
    cookieLang("en");
    const html = await page();
    expect(html).toMatch(/<h1[^>]*>Delivery times/);
    for (const label of [
      "Dev and review time by person",
      "Week by week",
      "Recently finished",
      "How this is measured",
      "Reviews →",
    ]) {
      expect(html).toContain(label);
    }
    expect(mainTag("/flow")).not.toContain('dir="ltr"');
  });

  it("has the same key tree in English and Hebrew for delivery and trends", () => {
    expect(keys(he.delivery).sort()).toEqual(keys(en.delivery).sort());
    expect(keys(he.trends).sort()).toEqual(keys(en.trends).sort());
  });

  it("gives the Hebrew range buttons Hebrew words", async () => {
    cookieLang("he");
    const html = await page();
    expect(html).toContain(he.delivery.range(30));
    expect(html).toContain(he.delivery.range(90));
    expect(html).not.toContain(en.delivery.range(30));
    cookieLang("en");
  });

  it("names the Hebrew tab group and range group in Hebrew, and English in English", async () => {
    cookieLang("he");
    let html = await page();
    expect(html).toContain(`aria-label="${he.team.views}"`);
    expect(html).toContain(`aria-label="${he.delivery.rangeNav}"`);
    expect(html).not.toContain(`aria-label="${en.team.views}"`);
    expect(html).not.toContain(`aria-label="${en.delivery.rangeNav}"`);
    cookieLang("en");
    html = await page();
    expect(html).toContain(`aria-label="${en.team.views}"`);
    expect(html).toContain(`aria-label="${en.delivery.rangeNav}"`);
  });

  it("with old data: the sync note shows in Hebrew, and the partial note for a longer range", async () => {
    // Widening history to 90 days without a new sync leaves the stored Jira history at 30 days.
    db.saveJira({ issues: [issue("WEB-1")], transitions: [], sprints: [], users: [], historyDays: 30 });
    db.saveSettings({ historyDays: 90 });
    const kept = jiraDays(db.loadSnapshot().settings);
    cookieLang("he");
    expect(await page()).toContain(he.delivery.sync(kept));
    expect(await page("90")).toContain(he.delivery.partialSync(kept));
    cookieLang("en");
    db.saveSettings({ historyDays: 30 });
    db.saveJira({ issues: [issue("WEB-1")], transitions: [], sprints: [], users: [], historyDays: 90 });
  });

  it("with no timed tickets: no 85% figure and no NaN in the bars", async () => {
    // The "How this is measured" drawer explains "85% ≤" in words, so the test looks for a figure: "85% ≤ time · n".
    const figure = /85% ≤ [^<]+ · \d+/;
    cookieLang("en");
    const html = await page();
    expect(html).not.toMatch(figure);
    expect(html).not.toContain("NaN");
    cookieLang("he");
    const hebrew = await page();
    expect(hebrew).not.toMatch(figure);
    expect(hebrew).not.toContain("NaN");
    cookieLang("en");
  });

  it("with no Jira data: the title, a line and a link to Settings, in both languages", async () => {
    db.saveJira({ issues: [], transitions: [], sprints: [], users: [], historyDays: 90 });
    cookieLang("en");
    let html = await page();
    expect(html).toContain(en.delivery.noJiraYet);
    expect(html).toContain(en.today.connectInSettings);
    expect(html).toContain('href="/settings"');
    cookieLang("he");
    html = await page();
    expect(html).toContain(he.delivery.noJiraYet);
    expect(html).toContain(he.today.connectInSettings);
    cookieLang("en");
    db.saveJira({ issues: [issue("WEB-1")], transitions: [], sprints: [], users: [], historyDays: 90 });
  });

  it("with no active member: no one on the team yet and a link to add people, in both languages", async () => {
    for (const [id, name, jira, github] of [
      [ana, "Ana", "j1", null],
      [ben, "Ben", null, "ben"],
    ] as const) {
      db.saveMember({
        id,
        name,
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: jira,
        githubLogin: github,
        active: false,
      });
    }
    cookieLang("en");
    let html = await page();
    expect(html).toContain(en.standup.noOne);
    expect(html).toContain(en.standup.addYourPeople);
    expect(html).toContain('href="/team/manage"');
    cookieLang("he");
    html = await page();
    expect(html).toContain(he.standup.noOne);
    expect(html).toContain(he.standup.addYourPeople);
    cookieLang("en");
    for (const [id, name, jira, github] of [
      [ana, "Ana", "j1", null],
      [ben, "Ben", null, "ben"],
    ] as const) {
      db.saveMember({
        id,
        name,
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: jira,
        githubLogin: github,
        active: true,
      });
    }
  });
});
