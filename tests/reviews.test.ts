import { describe, expect, it } from "vitest";
import { dist } from "@/lib/metrics";
import { reviewFigures, reviewPeriods, teamFigures } from "@/lib/reviews";
import type { Member, PresenceEntry, PullActivity, PullRequest, ReviewFigures, Snapshot, Sprint } from "@/lib/types";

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

  it("keeps the hours before the second ready, and books the draft stretch to the author", () => {
    // Opened ready Monday 5th; back to draft Wednesday 7th; ready again Friday 9th; merged the Monday after.
    const P = pull("o/r#11", { ...merged(12) });
    const A = activity("o/r#11", {
      readyAt: t(9, 9),
      firstReadyAt: null,
      redrafts: [{ from: t(7, 9), to: t(9, 9) }],
    });
    const ben = row(reviewFigures(snap({ pulls: [P] }), [A], START, END), "ben");
    // Monday 9:00 to Wednesday 9:00 and Friday 9:00 to Monday 9:00 are the reviewer's; Wednesday to Friday is the author's.
    expect(ben.hours.reviewer).toBeCloseTo(72);
    expect(ben.hours.author).toBeCloseTo(48);
  });

  it("does not let a review made while still a draft move the wait for review to the author", () => {
    // Ready Tuesday 9:00; Ana approves on Monday as a draft, and again on Wednesday 9:00 after ready.
    const P5 = pull("o/r#10", { ...merged(8) });
    const A5 = activity("o/r#10", {
      readyAt: t(6, 9),
      reviews: [
        { author: "Ana", state: "approved", at: t(5, 12) },
        { author: "Ana", state: "approved", at: t(7, 9) },
      ],
    });
    const ben = row(reviewFigures(snap({ pulls: [P5] }), [A5], START, END), "ben");
    // Tuesday 9:00 to Wednesday 9:00 is the reviewer's; approved then, so Wednesday 9:00 to Thursday 9:00 is the author's.
    expect(ben.hours.reviewer).toBeCloseTo(24);
    expect(ben.hours.author).toBeCloseTo(24);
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

  it("does not count a request on a draft closed as a draft as unanswered", () => {
    const draft = pull("o/r#7", { draft: true, closedAt: t(6, 9) });
    const A = activity("o/r#7", { requests: [{ reviewer: "Ana", at: t(5, 10), removedAt: null }] });
    const rows = reviewFigures(snap({ pulls: [draft] }), [A], START, END);
    expect(row(rows, "ana").unanswered).toBe(0);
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

  it("keeps the answered requests' hours, for the team median", () => {
    const ana = row(reviewFigures(snap({ pulls: [P1] }), [A1], START, END), "ana");
    expect(ana.responseHours).toHaveLength(1);
    expect(ana.responseHours[0]).toBeCloseTo(23);
  });
});

/** Local noon, so the day is the same whatever the time zone. */
const noon = (y: number, m: number, dd: number) => new Date(y, m, dd, 12).toISOString();
const sprintAt = (id: number, name: string, startAt: string | null, endAt: string | null): Sprint => ({
  id,
  name,
  state: "closed",
  startAt,
  endAt,
});
const NOW = new Date(2026, 0, 20, 12);
const S1 = sprintAt(1, "S1", noon(2025, 11, 24), noon(2026, 0, 6));
const S2 = sprintAt(2, "S2", noon(2026, 0, 7), noon(2026, 0, 15));

describe("review periods", () => {
  it("takes the sprint that ended last, and the sprint before it as the earlier period", () => {
    expect(reviewPeriods(snap({ sprints: [S1, S2] }), NOW)).toEqual({
      sprint: "S2",
      start: "2026-01-07",
      end: "2026-01-15",
      before: { start: "2025-12-24", end: "2026-01-06", sprint: "S1" },
      comparable: true,
      partial: false,
    });
  });

  it("compares with the same number of days just before when no sprint came before", () => {
    const p = reviewPeriods(snap({ sprints: [S2] }), NOW);
    expect(p.before).toEqual({ start: "2025-12-29", end: "2026-01-06", sprint: null });
  });

  it("does not take a sprint that ran in parallel as the sprint before", () => {
    const alone = reviewPeriods(snap({ sprints: [S2] }), NOW).before;
    // A closed sprint inside S2's dates ran at the same time, so it is not the sprint before.
    const inner = sprintAt(4, "Inner", noon(2026, 0, 8), noon(2026, 0, 13));
    expect(reviewPeriods(snap({ sprints: [inner, S2] }), NOW).before).toEqual(alone);
    expect(reviewPeriods(snap({ sprints: [S1, inner, S2] }), NOW).before).toEqual({
      start: "2025-12-24",
      end: "2026-01-06",
      sprint: "S1",
    });
  });

  it("uses the last 30 days when no sprint ended within them, and the 30 days before", () => {
    const old = sprintAt(3, "Old", noon(2025, 10, 10), noon(2025, 11, 1));
    for (const sprints of [[], [old]]) {
      expect(reviewPeriods(snap({ sprints }), NOW)).toEqual({
        sprint: null,
        start: "2025-12-22",
        end: "2026-01-20",
        before: { start: "2025-11-22", end: "2025-12-21", sprint: null },
        comparable: true,
        partial: false,
      });
    }
  });

  it("ignores a sprint without both dates", () => {
    const broken = sprintAt(3, "Broken", null, noon(2026, 0, 19));
    expect(reviewPeriods(snap({ sprints: [broken, S2] }), NOW).sprint).toBe("S2");
  });

  it("ends a sprint closed early at its completion, and never after today", () => {
    const planned = { ...S2, endAt: noon(2026, 0, 30) };
    expect(reviewPeriods(snap({ sprints: [planned] }), NOW)).toMatchObject({ start: "2026-01-07", end: "2026-01-20" });
    const early = { ...planned, completedAt: noon(2026, 0, 12) };
    expect(reviewPeriods(snap({ sprints: [early] }), NOW)).toMatchObject({ start: "2026-01-07", end: "2026-01-12" });
  });

  it("is not comparable when the earlier period starts before the history kept", () => {
    const short = snap({ sprints: [], settings: { ...snap().settings, historyDays: 30 } });
    expect(reviewPeriods(short, NOW).comparable).toBe(false);
  });

  it("is not comparable when the last GitHub sync reached less far back than the setting", () => {
    const widened = snap({ sprints: [], settings: { ...snap().settings, historyDays: 90, githubSyncedDays: 30 } });
    expect(reviewPeriods(widened, NOW)).toMatchObject({ comparable: false, partial: false, resync: true });
  });

  it("is partial when the current period starts before the history kept", () => {
    const longSprint = sprintAt(5, "Long", noon(2025, 11, 11), noon(2026, 0, 19));
    const settings = { ...snap().settings, historyDays: 30 };
    const periods = reviewPeriods(snap({ sprints: [longSprint], settings }), NOW);
    expect(periods).toMatchObject({ start: "2025-12-11", end: "2026-01-19", comparable: false, partial: true });
  });

  it("is not partial when the current period starts on the oldest day kept", () => {
    const oldestDay = sprintAt(5, "Oldest", noon(2025, 11, 22), noon(2026, 0, 19));
    const settings = { ...snap().settings, historyDays: 30 };
    const periods = reviewPeriods(snap({ sprints: [oldestDay], settings }), NOW);
    expect(periods).toMatchObject({ start: "2025-12-22", partial: false });
  });
});

describe("team figures", () => {
  const fig = (over: Partial<ReviewFigures>): ReviewFigures => ({
    memberId: 1,
    githubLogin: "x",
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

  it("sums counts and hours, and takes the median over all answers", () => {
    const team = teamFigures([
      fig({
        reviewsGiven: 2,
        responseHours: [1],
        response: dist([1]),
        closed: 1,
        hours: { reviewer: 10, author: 1, checks: 0 },
      }),
      fig({
        memberId: 2,
        reviewsGiven: 3,
        responseHours: [10, 20],
        response: dist([10, 20]),
        closed: 2,
        hours: { reviewer: 5, author: 2, checks: 1 },
        rounds: 1,
      }),
    ]);
    expect(team.reviewsGiven).toBe(5);
    expect(team.closed).toBe(3);
    expect(team.rounds).toBe(1);
    expect(team.hours).toEqual({ reviewer: 15, author: 3, checks: 1 });
    expect(team.responseHours).toEqual([1, 10, 20]);
    expect(team.response).toEqual({ n: 3, median: 10, p85: 17 });
  });

  it("has no median when nobody answered", () => {
    expect(teamFigures([fig({}), fig({ memberId: 2 })]).response).toEqual({ n: 0, median: null, p85: null });
  });
});
