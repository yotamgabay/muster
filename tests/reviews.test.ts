import { describe, expect, it } from "vitest";
import { reviewFigures } from "@/lib/reviews";
import type { Member, PresenceEntry, PullActivity, PullRequest, Snapshot } from "@/lib/types";

/** Local time in January 2026. The 5th is a Monday; the 10th and 11th are a weekend. */
const t = (day: number, hour = 0, minute = 0) => new Date(2026, 0, day, hour, minute).toISOString();
const d = (day: number) => `2026-01-${String(day).padStart(2, "0")}`;
const START = "2026-01-01";
const END = "2026-01-31";

const member = (id: number, name: string, githubLogin: string, active = true): Member => ({
  id,
  name,
  role: "",
  groupName: "",
  focus: 100,
  jiraAccountId: null,
  githubLogin,
  active,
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
    },
    ...over,
  };
}
const row = (rows: ReturnType<typeof reviewFigures>, login: string) => {
  const r = rows.find((x) => x.githubLogin === login);
  if (!r) throw new Error(`no row for ${login}`);
  return r;
};

// Ben's pull request, merged on Thursday; Ana reviews it on Tuesday.
const P1 = pull("o/r#1", { ...merged(8) });
const A1 = activity("o/r#1", {
  requests: [{ reviewer: "Ana", at: t(5, 10), removedAt: null }],
  reviews: [{ author: "Ana", state: "approved", at: t(6, 9) }],
  comments: [
    { author: "Ana", at: t(6, 10), kind: "review" },
    { author: "ben", at: t(6, 11), kind: "issue" },
  ],
  commits: [{ at: t(5, 9), checks: "passed", checkedAt: t(5, 9) }],
});

describe("review figures", () => {
  it("counts reviews, response time, comments and closed pulls", () => {
    const rows = reviewFigures(snap({ pulls: [P1] }), [A1], START, END);
    expect(rows.map((r) => r.githubLogin)).toEqual(["ana", "ben"]);
    const ana = row(rows, "ana");
    expect(ana).toMatchObject({ memberId: 1, reviewsGiven: 1, commentsGiven: 1, commentsReceived: 0, unanswered: 0 });
    expect(ana.response.n).toBe(1);
    expect(ana.response.median).toBeCloseTo(23);
    const ben = row(rows, "ben");
    expect(ben).toMatchObject({ reviewsGiven: 0, commentsGiven: 0, commentsReceived: 1, closed: 1, checksKnown: 1 });
    expect(ben.response).toEqual({ n: 0, median: null, p85: null });
    // Ready Monday 9:00 to Monday 10:00 and to Tuesday 9:00 is the reviewer's; approved, so the author's until Thursday.
    expect(ben.hours.reviewer).toBeCloseTo(24);
    expect(ben.hours.author).toBeCloseTo(48);
    expect(ben.hours.checks).toBe(0);
  });

  it("counts a round of changes once, and the approval after the next commit", () => {
    const P2 = pull("o/r#2", { ...merged(9) });
    const A2 = activity("o/r#2", {
      requests: [{ reviewer: "Ana", at: t(5, 10), removedAt: null }],
      reviews: [
        { author: "Ana", state: "changes", at: t(6, 9) },
        { author: "Ana", state: "changes", at: t(6, 15) },
        { author: "Ana", state: "approved", at: t(8, 9) },
      ],
      commits: [
        { at: t(5, 9), checks: "passed", checkedAt: t(5, 9) },
        { at: t(7, 9), checks: "passed", checkedAt: t(7, 9) },
      ],
    });
    const rows = reviewFigures(snap({ pulls: [P2] }), [A2], START, END);
    const ben = row(rows, "ben");
    expect(ben.rounds).toBe(1);
    expect(ben.pullsWithChanges).toBe(1);
    // Reviewer: Monday 9:00 to Tuesday 9:00, and Wednesday 9:00 to Thursday 9:00 after the new commit.
    expect(ben.hours.reviewer).toBeCloseTo(48);
    // Author: Tuesday 9:00 to Wednesday 9:00, and Thursday 9:00 to Friday 9:00 after the approval.
    expect(ben.hours.author).toBeCloseTo(48);
    expect(row(rows, "ana").reviewsGiven).toBe(1);
  });

  it("counts failing checks until the next commit, and the three parts add up to the whole", () => {
    const P3 = pull("o/r#3", { ...merged(6) });
    const A3 = activity("o/r#3", {
      commits: [
        { at: t(5, 9), checks: "failed", checkedAt: t(5, 9, 30) },
        { at: t(5, 11), checks: "passed", checkedAt: t(5, 11) },
      ],
    });
    const ben = row(reviewFigures(snap({ pulls: [P3] }), [A3], START, END), "ben");
    expect(ben.hours.checks).toBeCloseTo(1.5);
    expect(ben.hours.reviewer).toBeCloseTo(22.5);
    expect(ben.hours.author).toBe(0);
    // Monday 9:00 to Tuesday 9:00 is 24 hours.
    expect(ben.hours.reviewer + ben.hours.author + ben.hours.checks).toBeCloseTo(24);
    expect(ben.checksKnown).toBe(1);
  });

  it("drops a request taken back before any review, and counts a repeat while pending once", () => {
    const P4 = pull("o/r#4", { ...merged(8) });
    const A4 = activity("o/r#4", {
      requests: [
        { reviewer: "Ana", at: t(5, 10), removedAt: t(5, 11) },
        { reviewer: "Ana", at: t(5, 12), removedAt: null },
        { reviewer: "Ana", at: t(5, 13), removedAt: null },
      ],
      reviews: [{ author: "Ana", state: "approved", at: t(6, 9) }],
    });
    const ana = row(reviewFigures(snap({ pulls: [P4] }), [A4], START, END), "ana");
    expect(ana.response.n).toBe(1);
    expect(ana.response.median).toBeCloseTo(21);
    expect(ana.unanswered).toBe(0);
  });

  it("counts unanswered requests only on merged or closed pulls, and leaves out drafts closed as drafts", () => {
    const open = pull("o/r#5");
    const done = pull("o/r#6", { ...merged(9) });
    const draft = pull("o/r#7", { draft: true, closedAt: t(6, 9) });
    const req = { reviewer: "Ana", at: t(5, 10), removedAt: null };
    const rows = reviewFigures(
      snap({ pulls: [open, done, draft] }),
      [
        activity("o/r#5", { requests: [req] }),
        activity("o/r#6", { requests: [req] }),
        activity("o/r#7", { readyAt: null }),
      ],
      START,
      END,
    );
    expect(row(rows, "ana").unanswered).toBe(1);
    expect(row(rows, "ben").closed).toBe(1);
  });

  it("leaves out a draft closed as a draft even if it was marked ready first", () => {
    const done = pull("o/r#6", { ...merged(9) });
    const draft = pull("o/r#8", { draft: true, closedAt: t(6, 9) });
    const rows = reviewFigures(
      snap({ pulls: [done, draft] }),
      [
        activity("o/r#6"),
        activity("o/r#8", {
          readyAt: t(5, 9),
          commits: [{ at: t(5, 9), checks: "passed", checkedAt: t(5, 9) }],
          reviews: [{ author: "Ana", state: "changes", at: t(5, 12) }],
        }),
      ],
      START,
      END,
    );
    const ben = row(rows, "ben");
    expect(ben.closed).toBe(1);
    expect(ben.checksKnown).toBe(0);
    expect(ben.rounds).toBe(0);
    expect(ben.pullsWithChanges).toBe(0);
  });

  it("gives every person a row of zeros with no data, and ignores pulls without activity", () => {
    const rows = reviewFigures(snap({ pulls: [P1] }), [], START, END);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r).toMatchObject({ reviewsGiven: 0, commentsGiven: 0, commentsReceived: 0, unanswered: 0, closed: 0 });
      expect(r.response.median).toBeNull();
      expect(r.hours).toEqual({ reviewer: 0, author: 0, checks: 0 });
    }
  });

  it("counts weekends, holidays and days off as not working, and lists people by name", () => {
    const zoe = member(3, "Zoe", "zoe");
    const cy = member(4, "Cy", "cy", false);
    const off: PresenceEntry = { memberId: 2, day: d(7), status: "vacation" };
    const holiday = { day: d(12), name: "Holiday" };
    const fri = pull("o/r#8", { createdAt: t(9, 9), ...merged(12) });
    const thu = pull("o/r#9", { ...merged(8) });
    const rows = reviewFigures(
      snap({ members: [zoe, BEN, cy, ANA], pulls: [fri, thu], presence: [off], holidays: [holiday] }),
      [activity("o/r#8", { readyAt: t(9, 9) }), activity("o/r#9", { readyAt: t(5, 9) })],
      START,
      END,
    );
    // Inactive Cy gets no row; the rows are in name order.
    expect(rows.map((r) => r.githubLogin)).toEqual(["ana", "ben", "zoe"]);
    // Friday 9:00 to Monday 9:00 is 15 hours with a holiday on Monday; Monday to Thursday with Ben's Wednesday off is 48 hours.
    expect(row(rows, "ben").hours.reviewer).toBeCloseTo(15 + 48);
  });
});
