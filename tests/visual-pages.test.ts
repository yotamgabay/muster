import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type TeamRowView, TeamTable } from "@/app/team/team-table";
import { formatHours, ReviewPanel } from "@/components/reviews";
import { Trends } from "@/components/trends";
import { dist } from "@/lib/metrics";
import type { ReviewPeriods } from "@/lib/reviews";
import type { TrendPoint } from "@/lib/trends";
import type { ReviewTotals } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  redirect: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/people/1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));

const count = (html: string, s: string) => html.split(s).length - 1;
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** True when `text` sits inside an "i" popover, so the page itself does not show it. */
const inPopover = (html: string, text: string) =>
  new RegExp(`popover="auto"[^>]*>[^<]*${escapeRegExp(text)}`).test(html);

// Review panel: the figures lead, the explaining sentences sit behind the "i" mark.
const period: ReviewPeriods = {
  sprint: "S2",
  start: "2026-01-07",
  end: "2026-01-15",
  before: { start: "2025-12-24", end: "2026-01-06", sprint: "S1" },
  comparable: true,
  partial: false,
};
const totals = (over: Partial<ReviewTotals> = {}): ReviewTotals => ({
  reviewsGiven: 0,
  response: dist([]),
  responseHours: [],
  commentsGiven: 0,
  commentsReceived: 0,
  unanswered: 0,
  closed: 0,
  hours: { reviewer: 0, author: 0, checks: 0 },
  checksKnown: 0,
  rounds: 0,
  pullsWithChanges: 0,
  ...over,
});
const review = (now: ReviewTotals, before: ReviewTotals | null) =>
  renderToStaticMarkup(createElement(ReviewPanel, { now, before, period }));

it("review panel: each explaining sentence sits only inside a popover", () => {
  const html = review(
    totals({ reviewsGiven: 2, commentsGiven: 1, commentsReceived: 4, closed: 6, rounds: 1, pullsWithChanges: 1 }),
    totals(),
  );
  for (const text of [
    "Other people’s pull requests reviewed",
    "On other people’s pull requests",
    "From others, on their own pull requests",
    "From ready to merged or closed, 6 pull requests",
    "On 1 of 6 closed pull requests. A new round needs a new commit in between",
  ]) {
    expect(inPopover(html, text)).toBe(true);
    expect(count(html, text)).toBe(1);
  }
});

it("review panel: too few shows a chip for samples of 1 to 4, and not from 5", () => {
  const few = review(
    totals({
      response: dist([2, 3]),
      responseHours: [2, 3],
      closed: 4,
      hours: { reviewer: 8, author: 4, checks: 0 },
      checksKnown: 4,
    }),
    totals(),
  );
  expect(count(few, "Too few")).toBeGreaterThanOrEqual(2);

  const enough = review(
    totals({
      response: dist([1, 2, 3, 4, 5]),
      responseHours: [1, 2, 3, 4, 5],
      closed: 5,
      hours: { reviewer: 8, author: 4, checks: 4 },
      checksKnown: 5,
    }),
    totals(),
  );
  expect(count(enough, "Too few")).toBe(0);
});

it("review panel: an arrow and the earlier figure when the earlier period exists, none when it does not", () => {
  const up = review(totals({ reviewsGiven: 3 }), totals({ reviewsGiven: 1 }));
  expect(up).toContain("▲");
  expect(up).toContain("Sprint before: 1");

  const down = review(totals({ reviewsGiven: 1 }), totals({ reviewsGiven: 3 }));
  expect(down).toContain("▼");

  const none = review(totals({ reviewsGiven: 3 }), null);
  expect(none).not.toMatch(/[▲▼＝]/);
  expect(none).not.toContain("Sprint before");
  expect(formatHours(null)).toBe("–");
});

// Trends: the "from start to done" note sits behind the "i"; the arrow shows the direction.
const dayAt = (i: number) => `2026-01-${String(1 + i * 7).padStart(2, "0")}`;
const trendPoints = (before: Partial<TrendPoint>, now: Partial<TrendPoint>): TrendPoint[] =>
  [0, 1, 2, 3, 4].map((i) => ({
    day: dayAt(i),
    pace: null,
    task: null,
    review: null,
    linked: false,
    ...(i === 4 ? now : before),
  }));

it("trends: notes sit behind the i mark, and up, down and steady show as arrows", () => {
  const html = renderToStaticMarkup(
    createElement(Trends, {
      points: trendPoints({ pace: 2, task: 2, review: 2 }, { pace: 2, task: 3, review: 1 }),
      name: "Team",
      unit: "tickets",
    }),
  );
  expect(count(html, "From start to done")).toBe(1);
  expect(inPopover(html, "From start to done")).toBe(true);
  expect(html).toContain("▲");
  expect(html).toContain("▼");
  expect(html).toContain("＝");
  expect(count(html, "<section")).toBe(3);
});

// Team table: a bar only where there is a number of days, a dash where there is none.
it("team table: a usual-time bar for a number of days, and a dash with its words for none", () => {
  const row = (over: Partial<TeamRowView>): TeamRowView => ({
    id: 1,
    name: "Ana",
    role: "",
    status: null,
    doing: [],
    usual: "",
    notes: 0,
    ...over,
  });
  const html = renderToStaticMarkup(
    createElement(TeamTable, {
      rows: [
        row({ id: 1, name: "Ana", usual: "A ticket usually takes 2.3 days", days: 2.3 }),
        row({ id: 2, name: "Bo", usual: "No finished tickets in 30 days", days: null }),
      ],
      hasWork: true,
      showToday: false,
    }),
  );
  expect(count(html, 'aria-label="2.3 days"')).toBe(1);
  expect(html).toContain('title="No finished tickets in 30 days"');
  expect(html).toContain("–");
  expect(count(html, 'aria-label="–"')).toBe(0);
});

// Sprint: the sentence that stated the load is gone, and the advice detail sits behind the "i".
it("sprint page source: no sentence about what the team usually finishes, and advice details in a popover", () => {
  const src = readFileSync(new URL("../src/app/planner/page.tsx", import.meta.url), "utf8");
  expect(src).not.toContain("The team usually finishes about");
  expect(src).toContain('<Info label="Details">');
  expect(src).toContain("✓ Nothing to change");
});

// Pages with data: a finished ticket within the last 30 days, with the clock set to 20 Jan 2026.
const dir = mkdtempSync(join(tmpdir(), "muster-visual-pages-"));
let db: typeof import("@/lib/db");
let FlowPage: typeof import("@/app/flow/page").default;
let PersonPage: typeof import("@/app/people/[id]/page").default;
let ana: number;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  FlowPage = (await import("@/app/flow/page")).default;
  PersonPage = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
  const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
  db.saveJira({
    issues: [
      {
        key: "WEB-2",
        summary: "Done thing",
        type: "Story",
        status: "Done",
        statusCategory: "done",
        assigneeId: "j1",
        points: 1,
        createdAt: at(5),
        resolvedAt: at(12),
        sprintId: null,
        url: "",
      },
    ],
    transitions: [
      { issueKey: "WEB-2", at: at(6), from: "To Do", to: "In Progress" },
      { issueKey: "WEB-2", at: at(12), from: "In Progress", to: "Done" },
    ],
    sprints: [],
    users: [],
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, 20, 12));
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

it("delivery times: the note sits behind the i mark, rows lead with figures, and the link reads Reviews", async () => {
  const html = renderToStaticMarkup(await FlowPage({ searchParams: Promise.resolve({}) }));
  expect(html).toContain("85% ≤");
  expect(inPopover(html, "Median dev plus median review. Listed by name.")).toBe(true);
  expect(count(html, "Listed by name")).toBe(1);
  expect(html).not.toContain("Code review figures are on");
});

it("delivery times: no estimate panel and no story points, and the panels keep their names", async () => {
  const html = renderToStaticMarkup(await FlowPage({ searchParams: Promise.resolve({}) }));
  expect(html).not.toContain("What each estimate really takes");
  expect(html.replace(/ points="[^"]*"/g, "")).not.toMatch(/\bpoints?\b/i);
  expect(html).toContain("Dev and review time by person");
  expect(html).toContain("Week by week");
  expect(html).toContain("Reviews");
});

it("delivery times: the page source does not use the size chart or size table", () => {
  const source = readFileSync(join(process.cwd(), "src/app/flow/page.tsx"), "utf8");
  expect(source).not.toContain("SizeChart");
  expect(source).not.toContain("sizeTable");
});

it("person page: ticket time leads with figures, and the privacy note sits behind the i mark", async () => {
  const html = renderToStaticMarkup(
    await PersonPage({ params: Promise.resolve({ id: String(ana) }), searchParams: Promise.resolve({}) }),
  );
  expect(html).toContain("Ticket time");
  expect(inPopover(html, "Only you can see this.")).toBe(true);
  expect(html).not.toContain("of that in review");
});
