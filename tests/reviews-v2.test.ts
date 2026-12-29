import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewQueue } from "@/lib/review-queue";
import type { PullActivity, PullRequest, Snapshot } from "@/lib/types";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en", path: "/reviews" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => env.path,
  useSearchParams: () => new URLSearchParams(),
}));

/** January 2026: the 5th is a Monday. */
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
const now = new Date(2026, 0, 7, 10);

const pull = (n: number, over: Partial<PullRequest> = {}): PullRequest => ({
  id: `a/b#${n}`,
  repo: "a/b",
  number: n,
  title: `Pull ${n}`,
  author: "g1",
  createdAt: at(5),
  firstReviewAt: null,
  mergedAt: null,
  closedAt: null,
  additions: 312,
  deletions: 48,
  draft: false,
  issueKey: null,
  url: `https://github.com/a/b/pull/${n}`,
  ...over,
});
const activity = (n: number, over: Partial<PullActivity> = {}): PullActivity => ({
  pullId: `a/b#${n}`,
  readyAt: null,
  requests: [],
  reviews: [],
  comments: [],
  commits: [],
  ...over,
});
const asked = (reviewer: string, when = at(5)) => ({ reviewer, at: when, removedAt: null });
const review = (author: string, state: "approved" | "changes" | "commented", when = at(6)) => ({
  author,
  state,
  at: when,
});
const commit = (checks: "passed" | "failed" | null, runs?: PullActivity["commits"][number]["runs"]) => ({
  at: at(5),
  checks,
  checkedAt: null,
  runs,
});

describe("the review queue", () => {
  const snapshot = (pulls: PullRequest[]) =>
    ({ pulls, presence: [], holidays: [], settings: { workWeek: [1, 2, 3, 4, 5] } }) as unknown as Snapshot;
  const one = (a: PullActivity | null, over: Partial<PullRequest> = {}) =>
    reviewQueue(snapshot([pull(1, over)]), a ? [a] : [], now)[0]!;

  it("lists open pull requests that are not drafts, the longest ready first", () => {
    const s = snapshot([
      pull(1, { createdAt: at(6) }),
      pull(2, { createdAt: at(2) }),
      pull(3, { draft: true }),
      pull(4, { mergedAt: at(6) }),
      pull(5, { closedAt: at(6) }),
      pull(6, { createdAt: at(1), readyAt: at(7) }),
    ]);
    expect(reviewQueue(s, [], now).map((r) => r.pull.number)).toEqual([2, 1, 6]);
  });

  it("is unread without activity", () => {
    expect(one(null)).toMatchObject({ state: "unread", tone: "mut", need: 0 });
  });

  it("is failing when the last commit failed or one of its checks has", () => {
    expect(one(activity(1, { commits: [commit("failed")] }))).toMatchObject({ state: "failing", tone: "warn" });
    const running = commit(null, { passed: 1, failed: 1, running: 1 });
    expect(one(activity(1, { commits: [running] })).state).toBe("failing");
  });

  it("waits for changes until their author is asked again", () => {
    const reviews = [review("g2", "changes")];
    expect(one(activity(1, { reviews }))).toMatchObject({ state: "changes", tone: "warn", changer: "g2" });
    const again = one(activity(1, { reviews, requests: [asked("g2", at(6, 12))] }));
    expect(again).toMatchObject({ state: "waiting", reviewer: "g2", need: 1 });
  });

  it("is ready only with an approval and nobody still asked", () => {
    const reviews = [review("g2", "approved")];
    expect(one(activity(1, { reviews, requests: [asked("g2")] }))).toMatchObject({ state: "ready", tone: "ok" });
    expect(one(activity(1, { reviews, requests: [asked("g2"), asked("g3")] }))).toMatchObject({
      state: "waiting",
      reviewer: "g3",
      approvers: ["g2"],
      need: 2,
    });
  });

  it("warns about a wait of two working days or more", () => {
    const a = activity(1, { requests: [asked("g2")] });
    expect(one(a, { createdAt: at(5) }).tone).toBe("warn");
    expect(one(a, { createdAt: at(6) }).tone).toBe("mut");
  });

  it("words the wait in hours under a working day, else in days", () => {
    expect([0.01, 1 / 24, 0.5, 1, 2.1].map(en.reviews.age)).toEqual([
      "less than an hour",
      "1 hour",
      "12 hours",
      "1 day",
      "2 days",
    ]);
    expect([0.01, 1 / 24, 2 / 24, 1, 2, 3].map(he.reviews.age)).toEqual([
      "פחות משעה",
      "שעה",
      "שעתיים",
      "יום",
      "יומיים",
      "3 ימים",
    ]);
  });
});

describe("the Reviews page", () => {
  const dir = mkdtempSync(join(tmpdir(), "muster-reviews-v2-"));
  let db: typeof import("@/lib/db");
  let ReviewsPage: typeof import("@/app/reviews/page").default;

  const render = async (pr?: string) =>
    renderToStaticMarkup(await ReviewsPage({ searchParams: Promise.resolve({ pr }) })).replace(/<!-- -->/g, "");
  const titles = (html: string) => [...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map((m) => m[1]);
  const count = (html: string, part: string) => html.split(part).length - 1;

  beforeAll(async () => {
    process.env.MUSTER_DATA_DIR = dir;
    db = await import("@/lib/db");
    ReviewsPage = (await import("@/app/reviews/page")).default;
    db.setMode("live");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });
  beforeEach(() => {
    env.lang = "en";
  });
  afterAll(() => {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });

  it("offers only the Settings link when GitHub is not connected, keeps the figures link and opens nothing", async () => {
    const html = await render();
    expect(html).toContain("Connect GitHub in Settings");
    expect(html).not.toContain("GitHub is not connected");
    expect(html).not.toContain("No open pull requests");
    expect(html).toContain('href="/settings"');
    expect(html).toContain('href="/reviews/figures"');
    expect(titles(html)).toHaveLength(0);
  });

  it("says there are no open pull requests once connected", async () => {
    db.saveSettings({ workWeek: [1, 2, 3, 4, 5], githubRepos: ["a/b"] });
    expect(await render()).toContain("No open pull requests");
  });

  it("opens the oldest pull request, or the one asked for", async () => {
    for (const [i, name] of ["דנה כהן", "בועז לוי", "גיל בר"].entries())
      db.saveMember({
        name,
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: null,
        githubLogin: `g${i + 1}`,
        active: true,
      });
    db.saveGithub({
      pulls: [pull(1, { title: "ראשון", createdAt: at(2) }), pull(2, { title: "שני" })],
      users: [],
      activity: [
        {
          ...activity(1, {
            requests: [asked("g3")],
            reviews: [review("g2", "approved")],
            commits: [commit("failed", { passed: 4, failed: 2, running: 0 })],
          }),
          files: [
            { path: "src/a.ts", lines: 200 },
            { path: "src/b.ts", lines: 90 },
            { path: "src/c.ts", lines: 10 },
          ],
        },
        activity(2, { requests: [asked("g2")], commits: [commit("passed")] }),
      ],
    });
    const first = await render();
    expect(titles(first)).toHaveLength(1);
    expect(titles(first)[0]).toContain("ראשון");
    expect(first.indexOf("ראשון")).toBeLessThan(first.indexOf("שני"));
    expect(titles(await render("a/b#2"))[0]).toContain("שני");
    expect(titles(await render("a/b#99"))[0]).toContain("ראשון");
  });

  it("draws a block per check, the approvals still missing, the files and one action", async () => {
    const html = await render("a/b#1");
    expect(html).toContain("Two checks are failing");
    expect(html).toContain("דנה asked גיל to review");
    expect(count(html, "data-check")).toBe(6);
    expect(count(html, "h-7 min-w-0 flex-1 rounded bg-brand")).toBe(4);
    expect(count(html, "h-7 min-w-0 flex-1 rounded bg-spark")).toBe(2);
    expect(html).toContain("4 passed, 2 failed");
    expect(html).toContain("1 of 2");
    expect(count(html, "data-missing")).toBe(1);
    expect(count(html, '<span title="')).toBe(1);
    expect(html).toContain("+312  −48");
    expect(html.indexOf("src/a.ts")).toBeLessThan(html.indexOf("src/b.ts"));
    expect(html.indexOf("src/b.ts")).toBeLessThan(html.indexOf("src/c.ts"));
    expect(count(html, 'target="_blank"')).toBe(1);
    expect(html).toContain('href="https://github.com/a/b/pull/1"');
    expect(html).not.toMatch(/<button|Merge|Nudge/);
  });

  it("has one block and asks for a sync when the stored activity has no counts or files", async () => {
    const html = await render("a/b#2");
    expect(count(html, "data-check")).toBe(1);
    expect(html).toContain("Passed");
    expect(html).toContain("Sync GitHub to see files");
  });

  it("reads in Hebrew, right to left", async () => {
    env.lang = "he";
    const html = await render("a/b#1");
    for (const words of ["סקירות", "שתי בדיקות נכשלות", "4 עברו, 2 נכשלו", "1 מתוך 2", "הקבצים שהשתנו הכי הרבה"])
      expect(html).toContain(words);
    const text = html.replace(/<[^>]*>/g, " ").replace(/GitHub|src\/\w\.ts/g, "");
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
    const { MainFrame } = await import("@/components/main-frame");
    const frame = () => renderToStaticMarkup(createElement(MainFrame, null, "x"));
    expect(frame()).not.toContain('dir="ltr"');
    env.path = "/reviews/figures";
    expect(frame()).toContain('dir="ltr"');
    env.path = "/reviews";
  });

  it("states nothing about a pull request with no stored activity: a dash, no 'No checks' or 'None asked'", async () => {
    db.saveGithub({ pulls: [pull(3, { title: "Unread pull" })], users: [], activity: [] });
    const html = await render("a/b#3");
    expect(titles(html)[0]).toContain("Unread pull");
    expect(html).toContain("No review data");
    expect(html).not.toContain("No checks");
    expect(html).not.toContain("None asked");
    expect(count(html, "data-check")).toBe(1);
    expect(count(html, "data-missing")).toBe(0);
    expect(count(html, ">–<")).toBe(2);
  });
});
