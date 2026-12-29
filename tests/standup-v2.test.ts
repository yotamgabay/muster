import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { formatDay } from "@/lib/dates";
import type { Issue } from "@/lib/types";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en", path: "/standup" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => env.path,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/standup/copy", async () => {
  const react = await import("react");
  return { CopyButton: ({ label }: { label: string }) => react.createElement("button", null, label) };
});

const dir = mkdtempSync(join(tmpdir(), "muster-standup-v2-"));
let db: typeof import("@/lib/db");
let brief: typeof import("@/lib/brief");
let StandupPage: typeof import("@/app/standup/page").default;
let MainFrame: typeof import("@/components/main-frame").MainFrame;
let ana: number;
let ben: number;
let cara: number;

/** Wednesday 7 January 2026, mid-morning: a working day. The last working day is Tuesday 6 January. */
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
  StandupPage = (await import("@/app/standup/page")).default;
  MainFrame = (await import("@/components/main-frame")).MainFrame;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  // Ana has work under way, Ben has no Jira account, Cara has Jira and no work.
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
  cara = db.saveMember({
    name: "Cara",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j3",
    githubLogin: null,
    active: true,
  });
  db.saveJira({ issues: [issue("WEB-1")], transitions: [], sprints: [], users: [], historyDays: 90 });
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const page = async () => renderToStaticMarkup(await StandupPage());
const mainTag = (path: string) => {
  env.path = path;
  return renderToStaticMarkup(createElement(MainFrame, null, "x")).match(/<main[^>]*>/)?.[0] ?? "";
};

describe("Standup in the v2 look", () => {
  it("in English: the title, a row per active person with a link, the tags and the copy button", async () => {
    env.lang = "en";
    const html = await page();
    expect(html).toContain(en.standup.title);
    for (const id of [ana, ben, cara]) expect(html).toContain(`href="/people/${id}"`);
    expect(html).toContain("WEB-1");
    expect(html).toContain(en.standup.tags.doing);
    expect(html).toContain(en.today.copy);
    expect(html).not.toContain('dir="ltr"');
  });

  it("in Hebrew: the Hebrew title and tags, and none of the English ones", async () => {
    env.lang = "he";
    const html = await page();
    expect(html).toContain(he.standup.title);
    expect(html).toContain(he.standup.tags.doing);
    expect(html).toContain(he.today.notLinked);
    expect(html).toContain(he.standup.noTracked);
    for (const english of [en.standup.title, en.standup.tags.finished, en.standup.tags.doing, en.standup.noTracked]) {
      expect(html).not.toContain(english);
    }
    expect(html).not.toContain('dir="ltr"');
    env.lang = "en";
  });

  it("does not force the main column left to right on /standup, and still does on other pages", () => {
    expect(mainTag("/standup")).not.toContain("dir=");
    expect(mainTag("/standup")).not.toContain("lang=");
    expect(mainTag("/team/manage")).toContain('dir="ltr"');
    env.path = "/standup";
  });

  it("says Jira not linked for a person without a Jira account, and No tracked work for one with no work", async () => {
    env.lang = "en";
    const html = await page();
    expect(html).toContain(en.today.notLinked);
    expect(html).toContain(en.standup.noTracked);
    const text = brief.standupText(brief.standup(db.loadSnapshot(), NOW), "2026-01-07");
    expect(text).toContain("Ben\n- Jira not linked");
    expect(text).toContain("Cara\n- No tracked work");
  });

  it("copies the text in the chosen language, with the same people and numbers", () => {
    const st = brief.standup(db.loadSnapshot(), NOW);
    const day = formatDay("2026-01-07", { weekday: "long", day: "numeric", month: "long" }, "he-IL");
    const hebrew = brief.standupText(st, "2026-01-07", he.standup, "he-IL", he.today.notLinked);
    expect(hebrew.split("\n")[0]).toBe(he.standup.text.header(day));
    expect(hebrew).toContain(`- ${he.standup.text.inProgress}: WEB-1 Thing`);
    expect(hebrew).toContain(`Ben\n- ${he.today.notLinked}`);
    expect(hebrew).not.toContain("In progress");

    const english = brief.standupText(st, "2026-01-07");
    expect(english).toBe(brief.standupText(st, "2026-01-07", en.standup, "en-GB", en.today.notLinked));
    expect(english).toContain("- In progress: WEB-1 Thing");
  });

  it("has the same key tree in English and Hebrew, functions counted as keys", () => {
    const keys = (o: Record<string, unknown>): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === "object" && v !== null ? keys(v as Record<string, unknown>).map((p) => `${k}.${p}`) : [k],
      );
    expect(keys(he.standup).sort()).toEqual(keys(en.standup).sort());
  });

  it("with no Jira data: the title, a line and a link to Settings", async () => {
    db.saveJira({ issues: [], transitions: [], sprints: [], users: [], historyDays: 90 });
    env.lang = "en";
    const html = await page();
    expect(html).toContain(en.today.noJira);
    expect(html).toContain(en.today.connectInSettings);
    expect(html).toContain('href="/settings"');
  });

  it("with no active member: no one on the team yet, and a link to add people", async () => {
    db.saveJira({ issues: [issue("WEB-1")], transitions: [], sprints: [], users: [], historyDays: 90 });
    for (const [id, name, jira] of [
      [ana, "Ana", "j1"],
      [ben, "Ben", null],
      [cara, "Cara", "j3"],
    ] as const) {
      db.saveMember({
        id,
        name,
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: jira,
        githubLogin: null,
        active: false,
      });
    }
    env.lang = "en";
    const html = await page();
    expect(html).toContain(en.standup.noOne);
    expect(html).toContain(en.standup.addYourPeople);
    expect(html).toContain('href="/team/manage"');
  });

  it("shows the Away line for someone on leave today, in both languages", async () => {
    // The test before this one makes everyone inactive; bring the team back first.
    for (const [id, name, jira, github] of [
      [ana, "Ana", "j1", null],
      [ben, "Ben", null, "ben"],
      [cara, "Cara", "j3", null],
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
    db.setPresence([{ memberId: ben, day: "2026-01-07" }], "vacation");
    env.lang = "en";
    expect(await page()).toContain(en.standup.away("Ben (vacation)"));
    env.lang = "he";
    expect(await page()).toContain(he.standup.away(`Ben (${he.presence.vacation})`));
    env.lang = "en";
    db.setPresence([{ memberId: ben, day: "2026-01-07" }], null);
  });
});
