import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ReviewGridTable } from "@/components/review-charts";
import { addDays, today } from "@/lib/dates";
import { type PeriodKey, pickPeriod, reviewPage } from "@/lib/reviews";
import { type RawDetail, type RawReview, toActivity } from "@/lib/sync/github";
import type { Issue, Member, PullActivity, PullRequest, Snapshot, Sprint } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/reviews",
  useSearchParams: () => new URLSearchParams(),
}));

/** Local time in January 2026. The 5th is a Monday; the 10th and 11th are a weekend. */
const t = (day: number, hour = 0, minute = 0) => new Date(2026, 0, day, hour, minute).toISOString();
const START = "2026-01-01";
const END = "2026-01-31";
const NOW = new Date(2026, 0, 31, 12);

const member = (id: number, name: string, githubLogin: string): Member => ({
  id,
  name,
  role: "",
  groupName: "",
  focus: 100,
  jiraAccountId: null,
  githubLogin,
  active: true,
});
const ANA = member(1, "Ana", "ana");
const BEN = member(2, "Ben", "ben");

function pull(id: string, over: Partial<PullRequest> = {}): PullRequest {
  return {
    id,
    repo: "o/r",
    number: Number(id.split("#")[1]),
    title: id,
    author: "ben",
    createdAt: t(5, 9),
    firstReviewAt: null,
    mergedAt: null,
    closedAt: null,
    additions: 1,
    deletions: 1,
    draft: false,
    issueKey: null,
    url: "",
    ...over,
  };
}
const merged = (day: number, hour = 9) => ({ mergedAt: t(day, hour), closedAt: t(day, hour) });

function activity(pullId: string, over: Partial<PullActivity> = {}): PullActivity {
  return { pullId, readyAt: t(5, 9), requests: [], reviews: [], comments: [], commits: [], ...over };
}

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    members: [ANA, BEN],
    presence: [],
    holidays: [],
    issues: [],
    transitions: [],
    pulls: [],
    sprints: [],
    settings: {
      workWeek: [1, 2, 3, 4, 5],
      devStatuses: ["In Progress"],
      reviewStatuses: ["In Review"],
      doneStatuses: ["Done"],
      blockedStatuses: ["Blocked"],
      historyDays: 90,
      jiraSite: "",
      jiraEmail: "",
      jiraProjects: [],
      jiraBoardId: null,
      githubHost: "github.com",
      githubAuth: "cli",
      githubRepos: [],
      hebrewHolidays: false,
      llmUrl: "",
      summaryModel: "",
      wordsModel: "fast",
      googleClientId: "",
      llmModel: "",
      taskHow: "",
      taskTitle: "{title}",
      taskBody: "",
      taskProject: "",
      taskType: "Task",
      taskLang: "meeting",
    },
    ...over,
  };
}

const sprint = (over: Partial<Sprint>): Sprint => ({
  id: 1,
  name: "S",
  state: "closed",
  startAt: null,
  endAt: null,
  completedAt: null,
  ...over,
});
const S1 = sprint({
  id: 1,
  name: "S1",
  startAt: new Date(2025, 11, 22).toISOString(),
  endAt: new Date(2026, 0, 4).toISOString(),
});
const S2 = sprint({
  id: 2,
  name: "S2",
  startAt: new Date(2026, 0, 5).toISOString(),
  endAt: new Date(2026, 0, 18).toISOString(),
  completedAt: new Date(2026, 0, 16).toISOString(),
});
const S3 = sprint({
  id: 3,
  name: "S3",
  state: "active",
  startAt: new Date(2026, 0, 19).toISOString(),
  endAt: new Date(2026, 1, 1).toISOString(),
});
const TODAY = new Date(2026, 0, 20, 12);

describe("pickPeriod", () => {
  const pick = (key: PeriodKey, s = snap({ sprints: [S1, S2, S3] })) => pickPeriod(s, TODAY, key);

  it("this sprint: the active sprint so far, against the same days from the latest closed sprint's start", () => {
    expect(pick("sprint")).toMatchObject({
      key: "sprint",
      sprint: "S3",
      start: "2026-01-19",
      end: "2026-01-20",
      before: { start: "2026-01-05", end: "2026-01-06", sprint: "S2" },
      comparable: true,
      partial: false,
    });
  });

  it("last sprint: the latest closed sprint, against the one before, capped so they never share a day", () => {
    expect(pick("last")).toMatchObject({
      key: "last",
      sprint: "S2",
      start: "2026-01-05",
      end: "2026-01-16",
      before: { start: "2025-12-22", end: "2026-01-04", sprint: "S1" },
    });
  });

  it("30 and 90 days end today, against the same number of days just before", () => {
    const thirty = pick("30");
    const start = addDays("2026-01-20", -29);
    expect(thirty).toMatchObject({ key: "30", sprint: null, start, end: "2026-01-20" });
    expect(thirty.before).toEqual({ start: addDays(start, -30), end: addDays(start, -1), sprint: null });
  });

  it("falls back to 30 days when the sprint is missing, or the key is unknown", () => {
    expect(pickPeriod(snap({ sprints: [S1] }), TODAY, "sprint").key).toBe("30");
    expect(pickPeriod(snap({ sprints: [S3] }), TODAY, "last").key).toBe("30");
    expect(pickPeriod(snap(), TODAY, "bogus" as PeriodKey).key).toBe("30");
  });

  it("90 days with history kept for 90 is not comparable, since the earlier period is older", () => {
    const ninety = pick("90");
    expect(ninety.start).toBe(addDays("2026-01-20", -89));
    expect(ninety.comparable).toBe(false);
    expect(ninety.partial).toBe(false);
  });
});

describe("reviewPage: speed", () => {
  const P1 = pull("o/r#1", merged(8));
  const A1 = activity("o/r#1", {
    reviews: [{ author: "Ana", state: "approved", at: t(6, 9) }],
  });

  it("measures the first review and the merge in working hours", () => {
    const page = reviewPage(snap({ pulls: [P1] }), [A1], START, END, NOW);
    // Monday 9:00 to Tuesday 9:00 is one working day; Monday 9:00 to Thursday 9:00 is three.
    expect(page.speed.firstReview).toEqual({ n: 1, median: 24, p85: 24 });
    expect(page.speed.merge).toEqual({ n: 1, median: 72, p85: 72 });
  });

  it("skips self-reviews and weekends", () => {
    const P2 = pull("o/r#2", { createdAt: t(9, 9), ...merged(12, 9) });
    const A2 = activity("o/r#2", {
      readyAt: t(9, 9),
      reviews: [
        { author: "ben", state: "commented", at: t(9, 10) },
        { author: "Ana", state: "approved", at: t(12, 9) },
      ],
    });
    const page = reviewPage(snap({ pulls: [P2] }), [A2], START, END, NOW);
    // Friday 9:00 to Monday 9:00 is two days, less the weekend: one working day.
    expect(page.speed.firstReview).toMatchObject({ n: 1, median: 24 });
  });

  it("does not count a review made while still a draft; the first one after ready is used", () => {
    // Ready Tuesday 9:00, reviewed Monday 12:00 as a draft and Wednesday 9:00 after ready: one working day.
    const P3 = pull("o/r#3", merged(8));
    const A3 = activity("o/r#3", {
      readyAt: t(6, 9),
      reviews: [
        { author: "Ana", state: "commented", at: t(5, 12) },
        { author: "Ana", state: "approved", at: t(7, 9) },
      ],
    });
    const page = reviewPage(snap({ pulls: [P3] }), [A3], START, END, NOW);
    expect(page.speed.firstReview).toEqual({ n: 1, median: 24, p85: 24 });
  });

  it("leaves out a pull request reviewed only while a draft, from speed and the week it was reviewed", () => {
    const P3 = pull("o/r#3", merged(8));
    const A3 = activity("o/r#3", {
      readyAt: t(6, 9),
      reviews: [{ author: "Ana", state: "commented", at: t(5, 12) }],
    });
    const page = reviewPage(snap({ pulls: [P3] }), [A3], START, END, NOW);
    expect(page.speed.firstReview.n).toBe(0);
    expect(page.weekly.find((w) => w.weekStart === "2026-01-05")?.firstReview.n).toBe(0);
  });

  it("gives eight to thirteen weeks, each with its own counts", () => {
    const page = reviewPage(snap({ pulls: [P1] }), [A1], START, END, NOW);
    expect(page.weekly).toHaveLength(8);
    const week = page.weekly.find((w) => w.weekStart === "2026-01-05");
    expect(week?.firstReview).toMatchObject({ n: 1, median: 24 });
    expect(week?.merge).toMatchObject({ n: 1, median: 72 });
  });

  it("never shows a week before the history kept", () => {
    const short = snap({ pulls: [P1], settings: { ...snap().settings, historyDays: 30 } });
    const page = reviewPage(short, [A1], START, END, NOW);
    expect(page.weekly.map((w) => w.weekStart)[0]).toBe("2025-12-29");
    expect(page.weekly).toHaveLength(5);
  });

  it("counts no day after the period end in the last week", () => {
    const days = [t(16, 23), t(17, 9)];
    const pulls = days.map((at, i) => pull(`o/r#${i + 1}`, { mergedAt: at, closedAt: at }));
    const acts = days.map((at, i) => activity(`o/r#${i + 1}`, { reviews: [{ author: "Ana", state: "approved", at }] }));
    const page = reviewPage(snap({ pulls }), acts, "2026-01-05", "2026-01-16", NOW);
    const last = page.weekly.at(-1);
    expect(last?.weekStart).toBe("2026-01-12");
    expect(last?.firstReview.n).toBe(1);
    expect(last?.merge.n).toBe(1);
  });
});

describe("reviewPage: the clock after a pull request is reopened as a draft", () => {
  /** A timeline and reviews as GitHub sends them, for toActivity. */
  const raw = (timeline: RawDetail["timelineItems"]["nodes"]): RawDetail => {
    const none = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] };
    return {
      id: "PR_1",
      timelineItems: { ...none, nodes: timeline },
      comments: none,
      reviewThreads: none,
      commits: none,
    };
  };
  const review = (login: string, at: string): RawReview => ({ submittedAt: at, state: "APPROVED", author: { login } });

  it("starts from the first ready, so a review made before going back to draft counts", () => {
    // Opened ready Monday 5th; reviewed Tuesday 6th; back to draft Wednesday 7th; ready again Friday 9th.
    const timeline = [
      { __typename: "ConvertToDraftEvent", createdAt: t(7, 9) },
      { __typename: "ReadyForReviewEvent", createdAt: t(9, 9) },
    ];
    const P = pull("o/r#1", merged(12));
    const A = toActivity("o/r#1", raw(timeline), [review("Ana", t(6, 9))]);
    const page = reviewPage(snap({ pulls: [P] }), [A], START, END, NOW);
    // Monday 9:00 to Tuesday 9:00 is one working day.
    expect(page.speed.firstReview).toEqual({ n: 1, median: 24, p85: 24 });
  });

  it("opened as a draft, starts from the first ready, and a review before that does not count", () => {
    // Created as a draft on Sunday 4th and reviewed then; ready Monday 5th; draft again Tuesday 6th; ready Thursday 8th.
    const timeline = [
      { __typename: "ReadyForReviewEvent", createdAt: t(5, 9) },
      { __typename: "ConvertToDraftEvent", createdAt: t(6, 9) },
      { __typename: "ReadyForReviewEvent", createdAt: t(8, 9) },
    ];
    const P = pull("o/r#2", { createdAt: t(4, 9), ...merged(12) });
    const A = toActivity("o/r#2", raw(timeline), [review("Ana", t(4, 12)), review("Ana", t(9, 9))]);
    const page = reviewPage(snap({ pulls: [P] }), [A], START, END, NOW);
    // Monday 9:00 to Friday 9:00 is four working days.
    expect(page.speed.firstReview).toEqual({ n: 1, median: 96, p85: 96 });
  });
});

describe("reviewPage: grid", () => {
  const reviewedBy = (n: number, reviewer: string, at = t(6, 9)) =>
    activity(`o/r#${n}`, { reviews: [{ author: reviewer, state: "approved", at }] });
  const threeBen = [1, 2, 3].map((n) => pull(`o/r#${n}`, merged(8)));
  const pulls = threeBen;

  it("counts distinct pull requests per author and reviewer, and ignores self-reviews", () => {
    const acts = [
      activity("o/r#1", {
        reviews: [
          { author: "ben", state: "commented", at: t(6, 10) },
          { author: "Ana", state: "approved", at: t(6, 9) },
          { author: "Ana", state: "commented", at: t(7, 9) },
        ],
      }),
      reviewedBy(2, "Ana"),
      reviewedBy(3, "Ana"),
    ];
    const { grid } = reviewPage(snap({ pulls }), acts, START, END, NOW);
    expect(grid.authors).toEqual([{ memberId: 2, name: "Ben" }]);
    expect(grid.reviewers).toEqual([{ memberId: 1, name: "Ana" }]);
    expect(grid.cells).toEqual([[3]]);
    expect(grid.totals).toEqual([3]);
    expect(grid.others).toEqual([0]);
    expect(grid.alone).toEqual([1]);
  });

  it("puts reviewers outside the team together as others, and then is no one alone", () => {
    const acts = [reviewedBy(1, "Ana"), reviewedBy(2, "Ana"), reviewedBy(3, "Ana"), reviewedBy(4, "Outsider")];
    const { grid } = reviewPage(snap({ pulls: [...pulls, pull("o/r#4", merged(8))] }), acts, START, END, NOW);
    expect(grid.reviewers).toEqual([{ memberId: 1, name: "Ana" }]);
    expect(grid.others).toEqual([1]);
    expect(grid.totals).toEqual([4]);
    expect(grid.alone).toEqual([null]);
  });

  it("tells namesake authors and reviewers apart by role, in the grid and the slowest list", () => {
    const dev = { ...member(3, "Dana", "dana-dev"), role: "Dev" };
    const qa = { ...member(4, "Dana", "dana-qa"), role: "QA" };
    const acts = [activity("o/r#1", { reviews: [{ author: "dana-qa", state: "approved", at: t(6, 9) }] })];
    const pulls = [pull("o/r#1", { author: "dana-dev", ...merged(8) })];
    const page = reviewPage(snap({ members: [dev, qa], pulls }), acts, START, END, NOW);
    expect(page.grid.authors).toEqual([{ memberId: 3, name: "Dana (Dev)" }]);
    expect(page.grid.reviewers).toEqual([{ memberId: 4, name: "Dana (QA)" }]);
    expect(page.slowest[0]?.authorName).toBe("Dana (Dev)");
  });

  it("needs three pull requests before saying one person alone reviews", () => {
    const { grid } = reviewPage(snap({ pulls: [pulls[0] as PullRequest] }), [reviewedBy(1, "Ana")], START, END, NOW);
    expect(grid.alone).toEqual([null]);
  });

  it("rings only the sole reviewer when two reviewers share a name", () => {
    const ana2 = member(3, "Ana", "ana2");
    const pulls4 = [...pulls, pull("o/r#4", { author: "ana", ...merged(8) })];
    const acts = [reviewedBy(1, "ana"), reviewedBy(2, "ana"), reviewedBy(3, "ana"), reviewedBy(4, "ana2")];
    const { grid } = reviewPage(snap({ members: [ANA, BEN, ana2], pulls: pulls4 }), acts, START, END, NOW);
    const html = renderToStaticMarkup(createElement(ReviewGridTable, { grid }));
    // Ben's three pull requests are reviewed by Ana (id 1) alone; the other Ana (id 3) reviewed none of them.
    const ringed = html.split("<td").filter((td) => td.includes("ring-2"));
    expect(ringed).toHaveLength(1);
    expect(ringed[0]).toContain(">3</td>");
    expect(html.match(/sr-only/g)).toHaveLength(1);
  });
});

describe("reviewPage: sizes", () => {
  it("splits at 100/101, 400/401 and 1000/1001 lines", () => {
    const sizes = [100, 101, 400, 401, 1000, 1001];
    const pulls = sizes.map((lines, i) => pull(`o/r#${20 + i}`, { additions: lines, deletions: 0, ...merged(8) }));
    const acts = pulls.map((p) => activity(p.id));
    const page = reviewPage(snap({ pulls }), acts, START, END, NOW);
    expect(page.sizes.map((z) => z.n)).toEqual([1, 2, 2, 1]);
    expect(page.sizes).toHaveLength(4);
    expect(page.sizes[0]?.median).toBe(72);
  });
});

describe("reviewPage: slowest", () => {
  // Merged after 1, 2, 3, 4, 5 and 6 working days from ready, the last two on the following week.
  const days = [6, 7, 8, 9, 12, 13];
  const pulls = days.map((d, i) => pull(`o/r#${30 + i}`, { createdAt: t(5, 9), ...merged(d) }));
  const acts = pulls.map((p) => activity(p.id));

  it("lists at most five, longest from ready to close first", () => {
    const page = reviewPage(snap({ pulls }), acts, START, END, NOW);
    expect(page.slowest).toHaveLength(5);
    expect(page.slowest.map((x) => x.hours)).toEqual([144, 120, 96, 72, 48]);
    expect(page.slowest.every((x) => x.merged && x.reason === "reviewer")).toBe(true);
    expect(page.slowest[0]?.authorName).toBe("Ben");
  });

  it("leaves out drafts closed without merge, and links the ticket when it is synced", () => {
    const draft = pull("o/r#99", { draft: true, issueKey: "ORB-1", closedAt: t(7, 9) });
    const issue: Issue = {
      key: "ORB-1",
      summary: "Export",
      type: "Story",
      status: "Done",
      statusCategory: "done",
      assigneeId: null,
      points: 2,
      createdAt: t(5, 9),
      resolvedAt: t(13, 9),
      sprintId: null,
      url: "https://acme.atlassian.net/browse/ORB-1",
    };
    const linked = pull("o/r#40", { issueKey: "ORB-1", ...merged(13) });
    const page = reviewPage(
      snap({ pulls: [...pulls, draft, linked], issues: [issue] }),
      [...acts, activity("o/r#99"), activity("o/r#40")],
      START,
      END,
      NOW,
    );
    expect(page.slowest.some((x) => x.pull.id === "o/r#99")).toBe(false);
    expect(page.slowest.find((x) => x.pull.id === "o/r#40")?.issue?.key).toBe("ORB-1");
    expect(page.slowest.filter((x) => x.pull.id !== "o/r#40").every((x) => x.issue === null)).toBe(true);
  });

  it("gives the wait for review to the reviewer when the only review was made while a draft", () => {
    // Ready Tuesday 9:00; Ana approves on Monday as a draft, and again on Wednesday 9:00 after ready.
    const P5 = pull("o/r#50", merged(8));
    const A5 = activity("o/r#50", {
      readyAt: t(6, 9),
      reviews: [
        { author: "Ana", state: "approved", at: t(5, 12) },
        { author: "Ana", state: "approved", at: t(7, 9) },
      ],
    });
    const page = reviewPage(snap({ pulls: [P5] }), [A5], START, END, NOW);
    expect(page.slowest).toHaveLength(1);
    expect(page.slowest[0]?.reason).toBe("reviewer");
  });
});

/* ---------- the page, with data in a temporary database ---------- */

const dir = mkdtempSync(join(tmpdir(), "muster-reviews-page-"));
let db: typeof import("@/lib/db");
let ReviewsPage: typeof import("@/app/reviews/page").default;
let FlowPage: typeof import("@/app/flow/page").default;
let PersonPage: typeof import("@/app/people/[id]/page").default;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  ReviewsPage = (await import("@/app/reviews/page")).default;
  FlowPage = (await import("@/app/flow/page")).default;
  PersonPage = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** An instant at local `hour` on the day `n` days before today. */
function ago(n: number, hour = 9): string {
  const [y = 0, m = 1, d = 1] = addDays(today(), -n).split("-").map(Number);
  return new Date(y, m - 1, d, hour).toISOString();
}

/** The blocks of the Reviews page, by their headings. */
const HEADINGS = [
  "First review",
  "In review",
  "Per ticket",
  "Where the time goes",
  "People",
  "Who reviews whom",
  "By size",
  "Slowest",
];
/** Headings and phrases of the page before it was made visual. */
const OLD_HEADINGS = [
  "How fast is review?",
  "Where does the time go?",
  "Who is carrying review?",
  "Who reviews whose work?",
  "Are big pull requests slow?",
  "What took longest, and why?",
];

describe("Reviews page", () => {
  let benId = 0;
  const page = async () => renderToStaticMarkup(await ReviewsPage({ searchParams: Promise.resolve({}) }));

  it("says GitHub is not connected when no repository is set", async () => {
    const html = await page();
    expect(html).toContain("GitHub is not connected");
    expect(html).toContain("Connect GitHub and sync in Settings");
    expect(html).toContain('href="/settings"');
  });

  it("says there is no review data yet when GitHub is set but not synced", async () => {
    db.saveSettings({ githubRepos: ["acme/web"] });
    const html = await page();
    expect(html).toContain("No review data from GitHub yet");
    expect(html).toContain("Sync GitHub in Settings");
  });

  it("says GitHub is not connected when the token sign-in has no saved token, even with a repository set", async () => {
    db.saveSettings({ githubRepos: ["acme/web"], githubAuth: "token" });
    try {
      const html = await page();
      expect(html).toContain("GitHub is not connected");
      expect(html).not.toContain("No review data from GitHub yet");
    } finally {
      db.saveSettings({ githubAuth: "cli" });
    }
  });

  it("links to Team when no one has a GitHub login", async () => {
    const base = { role: "", groupName: "", focus: 100, jiraAccountId: null, active: true };
    benId = db.saveMember({ ...base, name: "Ben", githubLogin: null });
    db.saveSettings({ githubRepos: ["acme/web"] });
    db.saveGithub({
      pulls: [pull("acme/web#1", { createdAt: ago(10), mergedAt: ago(8), closedAt: ago(8) })],
      users: [],
      activity: [
        activity("acme/web#1", { readyAt: ago(10), reviews: [{ author: "ana", state: "approved", at: ago(9) }] }),
      ],
      historyDays: 90,
    });
    const html = await page();
    expect(html).toContain("Link their GitHub logins");
    expect(html).toContain("No GitHub accounts linked");
    expect(html).toContain("Link their GitHub logins</a></div>");
    expect(html).not.toContain("to see team reviews");
  });

  it("shows the eight blocks, both marks, and people in name order", async () => {
    const base = { role: "", groupName: "", focus: 100, jiraAccountId: null, active: true };
    db.saveMember({ ...base, id: benId, name: "Ben", githubLogin: "ben" });
    db.saveMember({ ...base, name: "Ana", githubLogin: "ana" });
    const html = await page();
    for (const heading of HEADINGS) {
      expect(html).toContain(heading);
    }
    expect(html).toContain('aria-label="From Jira"');
    expect(html).toContain('aria-label="From GitHub"');
    expect(html.indexOf(">Ana</a>")).toBeLessThan(html.indexOf(">Ben</a>"));
  });

  it("keeps the info button and its popover out of the page heading", async () => {
    const heading = (await page()).match(/<h1[\s\S]*?<\/h1>/)?.[0] ?? "";
    expect(heading).toContain('aria-label="From Jira"');
    expect(heading).toContain('aria-label="From GitHub"');
    expect(heading).not.toContain("<button");
    expect(heading).not.toContain("popover");
    expect(heading).not.toContain("Working time leaves out");
    expect(await page()).toContain("Working time leaves out");
  });

  it("shows failing checks as not known, not zero, when no commit reports checks", async () => {
    // acme/web#1 is closed in the period and has no commits, so no check result is known.
    const html = await page();
    expect(html).toMatch(/Checks<\/p><p[^>]*>Not known<\/p>/);
    expect(html).toContain("failing checks not known");
    expect(html).not.toContain("was not known");
    expect(html).not.toMatch(/Checks<\/p><p[^>]*>[^<]*0\.0 days/);
  });

  it("shows the Per ticket figure as a dash, and the page renders, with no Jira data", async () => {
    const html = await page();
    expect(html).toMatch(/Per ticket[\s\S]*?<p class="text-4xl font-extrabold tracking-tight tabular-nums">–<\/p>/);
  });

  it("says No comparison, and shows no arrow, when there is no earlier data", async () => {
    db.saveSettings({ githubRepos: ["acme/web"], historyDays: 30 });
    const html = await page();
    expect(html).toContain("No comparison");
    expect(html).not.toMatch(/[▲▼＝]/);
  });

  it("Delivery times links to Reviews instead of showing review figures", async () => {
    const nav = renderToStaticMarkup(await FlowPage({ searchParams: Promise.resolve({}) }));
    expect(nav).not.toContain("Team reviews");
    expect(nav).not.toContain("By person");
    expect(nav).toContain('href="/reviews"');
  });

  it("says no review data, not None reviewed, when every team pull request in the period is unread", async () => {
    db.saveGithub({
      pulls: [
        pull("acme/web#7", { author: "ana", createdAt: ago(5), mergedAt: ago(3), closedAt: ago(3) }),
        pull("acme/web#8", { author: "ana", createdAt: ago(70), mergedAt: ago(60), closedAt: ago(60) }),
      ],
      users: [],
      activity: [
        activity("acme/web#8", { readyAt: ago(70), reviews: [{ author: "ben", state: "approved", at: ago(69) }] }),
      ],
      historyDays: 90,
    });
    const html = await page();
    expect(html).toContain("No review data");
    expect(html).not.toContain("None reviewed");
    expect(html).not.toContain("None merged");
    const first = html.split("<section").find((s) => s.includes("First review")) ?? "";
    expect(first).toMatch(/text-4xl[^>]*>–</);
    expect(first).toContain("No review data");
  });

  it("shows the People figures of outsiders' pull requests when every team pull request in the period is unread", async () => {
    db.saveGithub({
      pulls: [
        pull("acme/web#31", { author: "ana", createdAt: ago(5), mergedAt: ago(3), closedAt: ago(3) }),
        pull("acme/web#32", { author: "outsider", createdAt: ago(5), mergedAt: ago(3), closedAt: ago(3) }),
      ],
      users: [],
      activity: [
        activity("acme/web#32", {
          readyAt: ago(5),
          reviews: [{ author: "ben", state: "approved", at: ago(4) }],
        }),
      ],
      historyDays: 90,
    });
    const html = await page();
    expect(html).toContain("1 PR reviewed");
    expect(html).toContain("No review data for 1 of 1 PR<");
    expect(html).not.toContain("None reviewed");
  });

  it("says no review data, not None closed or None merged, when only the closed pull requests are unread", async () => {
    db.saveSettings({ githubRepos: ["acme/web"], historyDays: 90 });
    db.saveGithub({
      pulls: [
        pull("acme/web#11", { author: "ben", createdAt: ago(5) }),
        pull("acme/web#12", { author: "ben", createdAt: ago(6), mergedAt: ago(3), closedAt: ago(3) }),
      ],
      users: [],
      activity: [activity("acme/web#11", { readyAt: ago(5) })],
      historyDays: 90,
    });
    const html = await page();
    expect(html).toContain("No review data for 1 of 2 PRs");
    expect(html).not.toContain("None closed");
    expect(html).not.toContain("None merged");

    const person = renderToStaticMarkup(
      await PersonPage({ params: Promise.resolve({ id: String(benId) }), searchParams: Promise.resolve({}) }),
    );
    expect(person).toContain("No review data");
    expect(person).not.toContain("None closed");
  });

  it("says No comparison, and no change, when the whole earlier period is unread", async () => {
    db.saveSettings({ githubRepos: ["acme/web"], historyDays: 90 });
    db.saveGithub({
      pulls: [
        pull("acme/web#21", { author: "ana", createdAt: ago(3), mergedAt: ago(2), closedAt: ago(2) }),
        pull("acme/web#22", { author: "ana", createdAt: ago(42), mergedAt: ago(40), closedAt: ago(40) }),
      ],
      users: [],
      activity: [
        activity("acme/web#21", { readyAt: ago(3), reviews: [{ author: "ben", state: "approved", at: ago(2) }] }),
      ],
      historyDays: 90,
    });
    const html = await page();
    expect(html).toContain("No comparison");
    expect(html).toContain("No review data for the earlier period.");
    expect(html).not.toContain("than before");
    expect(html).not.toContain("same as before");
  });

  it("compares First review with the earlier period when its one read pull request was closed before it", async () => {
    db.saveGithub({
      pulls: [
        pull("acme/web#51", { author: "ana", createdAt: ago(80), mergedAt: ago(70), closedAt: ago(70) }),
        pull("acme/web#52", { author: "ana", createdAt: ago(45), mergedAt: ago(40), closedAt: ago(40) }),
        pull("acme/web#53", { author: "ana", createdAt: ago(5) }),
      ],
      users: [],
      activity: [
        activity("acme/web#51", { readyAt: ago(80), reviews: [{ author: "ben", state: "approved", at: ago(40) }] }),
        activity("acme/web#53", { readyAt: ago(5), reviews: [{ author: "ben", state: "approved", at: ago(3) }] }),
      ],
      historyDays: 90,
    });
    const html = await page();
    const section = html.split("<section").find((s) => s.includes("First review")) ?? "";
    expect(section).toMatch(/than before|same as before/);
    expect(html).not.toContain("No comparison");
  });

  it("shows the grid when a review in the period is on a pull request closed before it", async () => {
    db.saveGithub({
      pulls: [
        pull("acme/web#41", { author: "ana", createdAt: ago(60), mergedAt: ago(45), closedAt: ago(45) }),
        pull("acme/web#42", { author: "ana", createdAt: ago(5) }),
      ],
      users: [],
      activity: [
        activity("acme/web#41", { readyAt: ago(60), reviews: [{ author: "ben", state: "approved", at: ago(4) }] }),
      ],
      historyDays: 90,
    });
    const html = await page();
    const section = html.split("<section").find((s) => s.includes("Who reviews whom")) ?? "";
    expect(section).toMatch(/<th scope="row"[\s\S]*>Ana<\/a>/);
    expect(section).not.toContain("No review data");
  });

  it("shows the First review time when the only review in the period is on a pull request closed before it", async () => {
    db.saveGithub({
      pulls: [
        pull("acme/web#41", { author: "ana", createdAt: ago(60), mergedAt: ago(45), closedAt: ago(45) }),
        pull("acme/web#42", { author: "ana", createdAt: ago(5) }),
      ],
      users: [],
      activity: [
        activity("acme/web#41", { readyAt: ago(60), reviews: [{ author: "ben", state: "approved", at: ago(4) }] }),
      ],
      historyDays: 90,
    });
    const html = await page();
    const section = html.split("<section").find((s) => s.includes("First review")) ?? "";
    expect(section).toMatch(/>1 PR</);
    expect(section).not.toMatch(/text-4xl[^>]*>–</);
    expect(section).not.toContain("No review data");
    expect(section).toContain("median to first review, 1 pull request");
  });

  it("says 1 ticket, not 1 tickets, when one ticket is finished in the period by an active member", async () => {
    db.saveSettings({ historyDays: 90 });
    const base = { role: "", groupName: "", focus: 100, active: true, githubLogin: null };
    db.saveMember({ ...base, name: "Cy", jiraAccountId: "j-cy" });
    db.saveJira({
      issues: [
        {
          key: "WEB-9",
          summary: "Thing",
          type: "Story",
          status: "Done",
          statusCategory: "done",
          assigneeId: "j-cy",
          points: null,
          createdAt: ago(12),
          resolvedAt: ago(3),
          sprintId: null,
          url: "",
        },
      ],
      transitions: [
        { issueKey: "WEB-9", at: ago(10), from: "To Do", to: "In Progress" },
        { issueKey: "WEB-9", at: ago(3), from: "In Progress", to: "Done" },
      ],
      sprints: [],
      users: [],
      historyDays: 90,
    });
    const html = await page();
    const section = html.split("<section").find((s) => s.includes("Per ticket")) ?? "";
    expect(section).toMatch(/>1 ticket</);
    expect(section).not.toContain("1 tickets");
  });

  it("shows the grid, and the No review data chip, when the only review in the period is by someone outside the team", async () => {
    db.saveGithub({
      pulls: [
        pull("acme/web#41", { author: "ana", createdAt: ago(60), mergedAt: ago(45), closedAt: ago(45) }),
        pull("acme/web#42", { author: "ana", createdAt: ago(5) }),
      ],
      users: [],
      activity: [
        activity("acme/web#41", {
          readyAt: ago(60),
          reviews: [{ author: "outsider", state: "approved", at: ago(4) }],
        }),
      ],
      historyDays: 90,
    });
    const html = await page();
    const section = html.split("<section").find((s) => s.includes("Who reviews whom")) ?? "";
    expect(section).toMatch(/<th scope="row"[\s\S]*>Ana<\/a>/);
    expect(html).toContain("No review data for 1 of 1 PR<");
  });

  it("says GitHub is not connected on Reviews when no repository is set, even with stored pull requests", async () => {
    db.saveSettings({ githubRepos: [], githubAuth: "cli" });
    db.saveGithub({
      pulls: [pull("acme/web#1", { createdAt: ago(10), mergedAt: ago(8), closedAt: ago(8) })],
      users: [],
      activity: [activity("acme/web#1", { readyAt: ago(10) })],
      historyDays: 90,
    });
    try {
      const html = renderToStaticMarkup(await ReviewsPage({ searchParams: Promise.resolve({}) }));
      expect(html).toContain("GitHub is not connected");
      expect(html).not.toContain("Sync GitHub in Settings");
      for (const heading of HEADINGS) expect(html).not.toContain(heading);
    } finally {
      db.saveGithub({ pulls: [], users: [], activity: [], historyDays: 90 });
    }
  });
});

describe("Reviews page with sample data", () => {
  const render = async (period: string) =>
    renderToStaticMarkup(await ReviewsPage({ searchParams: Promise.resolve({ period }) }));

  beforeAll(() => {
    db.setMode("demo");
  });
  afterAll(() => {
    // Back to live, so the other blocks of this file keep their state.
    db.setMode("live");
  });

  it.each(["sprint", "last", "30", "90"])("shows all eight blocks with real content for period %s", async (period) => {
    const html = await render(period);
    for (const heading of HEADINGS) expect(html).toContain(heading);
    for (const heading of OLD_HEADINGS) expect(html).not.toContain(heading);
    expect(html).not.toContain("GitHub is not connected");
    expect(html).not.toContain("No review data from GitHub yet");
  });

  it("puts the explanations in popovers, not in the page text", async () => {
    const html = await render("90");
    expect(html).toMatch(
      /popover="auto"[^>]*>Response: median from review request to first review, then how many were answered\./,
    );
    expect(html).toMatch(
      /popover="auto"[^>]*>Distinct pull requests, without self-reviews\. A ring marks an author&#x27;s only reviewer\./,
    );
    expect(html).not.toMatch(/<p[^>]*>Response: median/);
  });

  it("shows the change from the earlier period as an arrow or an equals sign, with its words in the title", async () => {
    const html = await render("30");
    expect(html).toMatch(/title="[^"]* (faster|slower) than before"|title="same as before"/);
    expect(html).toMatch(/[▲▼＝]/);
  });

  it("gives the blocks a card shadow, defined in the styles and written up in the design notes", async () => {
    const root = process.cwd();
    expect(readFileSync(join(root, "src/app/globals.css"), "utf8")).toContain("--shadow-card:");
    expect(readFileSync(join(root, "DESIGN.md"), "utf8")).toContain("shadow-card");
    const sections = (await render("90")).split("<section").slice(1);
    expect(sections.length).toBeGreaterThan(0);
    for (const s of sections) expect(s.slice(0, s.indexOf(">"))).toContain("shadow-card");
  });

  it("lists people in name order with one line each, and a dash for an unknown check, never zero", async () => {
    const html = await render("90");
    const people = html.slice(html.indexOf(">People<"), html.indexOf(">Who reviews whom<"));
    expect(people).not.toContain('class="block');
    expect(html).not.toMatch(/Checks<\/p><p[^>]*>0%/);
  });

  it("lists the sample people in name order, with a grid row and weekly medians over 90 days", async () => {
    const html = await render("90");
    const names = ["Alex Moran", "Dana Okafor", "Eli Novak", "Maya Lindqvist", "Noor Haddad", "Sam Whitlock"];
    const at = names.map((n) => html.indexOf(`>${n}</a>`));
    for (const i of at) expect(i).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toMatch(/Week of [^<"]+: [^<"]+ median to first review, \d+ pull requests?/);
    expect(html).toMatch(/Week of [^<"]+: [^<"]+ median from dev start to done, \d+ tickets?/);
    expect(html).toMatch(
      /Per ticket[\s\S]*?<p class="text-4xl font-extrabold tracking-tight tabular-nums">\d+(\.\d)? days<\/p>/,
    );
    expect(html).toMatch(/<th scope="row"/);
  });

  it("draws no ticket week older than the Jira history kept, while GitHub keeps 90 days", async () => {
    const before = db.getSettings();
    db.saveSettings({ historyDays: 90, githubSyncedDays: 90, jiraSyncedDays: 30 });
    try {
      const html = await render("90");
      // A column's title ends in "no tickets", or in its median and count: "... from dev start to done, 3 tickets".
      const ticketWeeks = html.match(/<li title="Week of [^"]*(no|done, \d+) tickets?"/g) ?? [];
      const pullWeeks = html.match(/<li title="Week of [^"]*(no|review, \d+|merge, \d+) pull requests?"/g) ?? [];
      expect(ticketWeeks.length).toBeGreaterThanOrEqual(1);
      expect(ticketWeeks.length).toBeLessThanOrEqual(6);
      expect(pullWeeks.length).toBeGreaterThan(6);
    } finally {
      db.saveSettings({
        historyDays: before.historyDays,
        githubSyncedDays: before.githubSyncedDays ?? before.historyDays,
        jiraSyncedDays: before.jiraSyncedDays ?? before.historyDays,
      });
    }
  });

  it("links the ticket of a slow closed pull request in What took longest", async () => {
    const html = await render("90");
    expect(html).toMatch(/<a href="[^"]*" target="_blank" rel="noreferrer"[^>]*>ORB-\d+<\/a>/);
  });

  it("gives the review grid and the size chart a full row on wide screens", async () => {
    const html = await render("90");
    const sections = html.split("<section").slice(1);
    for (const heading of ["Who reviews whom", "By size"]) {
      const piece = sections.find((s) => s.includes(heading));
      expect(piece).toBeDefined();
      expect(piece?.slice(0, piece.indexOf(">"))).toContain("xl:col-span-2");
    }
  });

  it("lets column headings of the review grid wrap, except Author and the row names", async () => {
    const html = await render("90");
    const table = html.split("<table").find((t) => t.includes(">Author</th>")) ?? "";
    const colHeads = [...table.matchAll(/<th [^>]*scope="col"[^>]*>/g)].map((m) => m[0]);
    expect(colHeads.length).toBeGreaterThan(1);
    expect(colHeads.slice(1).some((t) => t.includes("whitespace-nowrap"))).toBe(false);
    expect(html).toContain('<th scope="row" class="whitespace-nowrap');
  });
});

describe("Reviews page: namesakes", () => {
  it("tells two Danas apart in the People table and the review grid", async () => {
    const base = { groupName: "", focus: 100, jiraAccountId: null, active: true };
    db.saveMember({ ...base, name: "Dana", role: "Dev", githubLogin: "dana-dev" });
    db.saveMember({ ...base, name: "Dana", role: "QA", githubLogin: "dana-qa" });
    // The block above ends with no repository set, which would show only "GitHub is not connected".
    db.saveSettings({ githubRepos: ["acme/web"], githubAuth: "cli" });
    db.saveGithub({
      pulls: [
        pull("acme/web#21", { author: "dana-dev", createdAt: ago(10), mergedAt: ago(8), closedAt: ago(8) }),
        pull("acme/web#22", { author: "dana-qa", createdAt: ago(10), mergedAt: ago(8), closedAt: ago(8) }),
      ],
      users: [],
      activity: [
        activity("acme/web#21", { readyAt: ago(10), reviews: [{ author: "dana-qa", state: "approved", at: ago(9) }] }),
        activity("acme/web#22", { readyAt: ago(10), reviews: [{ author: "dana-dev", state: "approved", at: ago(9) }] }),
      ],
      historyDays: 90,
    });
    const html = renderToStaticMarkup(await ReviewsPage({ searchParams: Promise.resolve({}) }));
    const people = html.slice(html.indexOf(">People<"), html.indexOf(">Who reviews whom<"));
    expect(people).toContain("Dana (Dev)");
    expect(people).toContain("Dana (QA)");
    const grid = html.split("<section").find((s) => s.includes("Who reviews whom")) ?? "";
    expect(grid).toContain("Dana (Dev)");
    expect(grid).toContain("Dana (QA)");
  });
});
