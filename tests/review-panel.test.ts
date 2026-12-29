import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { formatHours, ReviewPanel } from "@/components/reviews";
import { dist } from "@/lib/metrics";
import type { ReviewPeriods } from "@/lib/reviews";
import type { ReviewTotals } from "@/lib/types";

const count = (html: string, s: string) => html.split(s).length - 1;
const githubMarks = (html: string) => count(html, 'aria-label="From GitHub"');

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
const render = (now: ReviewTotals, before: ReviewTotals | null, team = false) =>
  renderToStaticMarkup(createElement(ReviewPanel, { now, before, period, team }));

it("says hours in words, and days from a day and a half", () => {
  expect(formatHours(0.4)).toBe("under 1 hour");
  expect(formatHours(1)).toBe("1 hour");
  expect(formatHours(3.4)).toBe("3 hours");
  expect(formatHours(23.6)).toBe("24 hours");
  expect(formatHours(48)).toBe("2.0 days");
  expect(formatHours(null)).toBe("–");
});

it("says when the earlier period is too old, and shows no earlier figure", () => {
  const html = render(totals({ reviewsGiven: 3 }), null);
  expect(html).toContain("Not enough history to compare with the earlier period.");
  expect(html).not.toContain("Sprint before");
  expect(html).not.toContain("days before");
  expect(html).toContain("Sprint S2, 7 Jan to 15 Jan");
});

it("writes a one-day period as one date", () => {
  const oneDay = { ...period, start: "2026-01-15", end: "2026-01-15" };
  const html = renderToStaticMarkup(createElement(ReviewPanel, { now: totals(), before: null, period: oneDay }));
  expect(html).toContain("Sprint S2, 15 Jan");
  expect(html).not.toContain("15 Jan to 15 Jan");
});

it("says the figures are partial when the period starts before the history kept", () => {
  const cut = { ...period, comparable: false, partial: true };
  const now = totals({ reviewsGiven: 3 });
  const html = renderToStaticMarkup(createElement(ReviewPanel, { now, before: null, period: cut }));
  expect(html).toContain("These figures are partial: this period starts before the history kept in Settings");
  expect(html).not.toContain("Not enough history to compare with the earlier period.");
});

it("marks the panel from GitHub once, and says what each figure counts", () => {
  const now = totals({
    reviewsGiven: 2,
    commentsGiven: 1,
    commentsReceived: 4,
    closed: 6,
    rounds: 1,
    pullsWithChanges: 1,
  });
  const html = render(now, totals());
  expect(githubMarks(html)).toBe(1);
  expect(html).toContain("Other people’s pull requests reviewed");
  expect(html).toContain("On other people’s pull requests");
  expect(html).toContain("From others, on their own pull requests");
  expect(html).toContain("Requests in this period with no review, on pull requests now merged or closed");
  expect(html).toContain("From ready to merged or closed, 6 pull requests");
  expect(html).toContain("On 1 of 6 closed pull requests. A new round needs a new commit in between");
  expect(html).toContain("Sprint before: 0");
});

it("gives one comments row for a team", () => {
  const html = render(totals({ commentsGiven: 5, commentsReceived: 5 }), totals(), true);
  expect(html).toContain(">Comments<");
  expect(html).not.toContain("Comments given");
  expect(html).not.toContain("Comments received");
});

it("says a team's reviews are counted once for each reviewer", () => {
  const html = render(totals({ reviewsGiven: 4 }), totals(), true);
  expect(html).toContain("Pull requests reviewed, counted once for each reviewer");
  expect(html).not.toContain("Other people’s pull requests reviewed");
});

it("shows unknown check results as a dash, not as zero days", () => {
  const html = render(totals({ closed: 3, hours: { reviewer: 6, author: 3, checks: 0 }, checksKnown: 0 }), totals());
  expect(html).toContain("Only 3, too few to judge");
  expect(html).toContain("Check results known for 0 of 3");
  expect(html).toMatch(/Failing checks<\/dt><dd[^>]*>–<\/dd>/);
  expect(html).not.toMatch(/Failing checks<\/dt><dd[^>]*>0\.0 days<\/dd>/);
});

it("says too few to judge under five, and a dash with no NaN when there is nothing", () => {
  const few = totals({
    response: dist([2, 3]),
    responseHours: [2, 3],
    closed: 4,
    hours: { reviewer: 8, author: 4, checks: 0 },
    checksKnown: 4,
  });
  const html = render(few, totals());
  expect(html).toContain("Only 2, too few to judge");
  expect(html).toContain("Only 4, too few to judge");
  expect(html).toContain("Sprint before: no data");

  const empty = render(totals(), totals());
  expect(empty).toContain("No requests answered");
  expect(empty).toContain("No pull requests closed");
  expect(empty).toContain("–");
  expect(empty).not.toMatch(/NaN|Infinity/);
});

it("says None closed in the two tiles that count pull requests, when none closed", () => {
  const html = render(totals({ closed: 0 }), totals({ closed: 0 }));
  expect(count(html, "None closed")).toBe(2);
  expect(count(html, "PRs")).toBe(0);
  expect(html).toMatch(/Time to close \(average\)(?:(?!<\/li>)[\s\S])*None closed/);
});

it("shows ＝ for a response time that reads the same in words, even when the raw hours differ", () => {
  const now = totals({ response: dist([3.1]), responseHours: [3.1] });
  const before = totals({ response: dist([3.2]), responseHours: [3.2] });
  const html = render(now, before);
  expect(html).toContain("3 hours");
  expect(html).toMatch(/Response time \(median\)(?:(?!<\/li>)[\s\S])*＝/);
  expect(html).not.toMatch(/Response time \(median\)(?:(?!<\/li>)[\s\S])*[▲▼]/);
});

/** One tile's HTML, from its label to the end of its list item. */
const tile = (html: string, label: string) =>
  html.slice(html.indexOf(label), html.indexOf("</li>", html.indexOf(label)));
const read = { total: 1, unread: 0 };
const unread = { total: 1, unread: 1 };

it("gives no earlier figure to a group whose earlier pull requests are all unread, and the others still compare", () => {
  const html = renderToStaticMarkup(
    createElement(ReviewPanel, {
      now: totals({ reviewsGiven: 2, commentsReceived: 4 }),
      before: totals({ reviewsGiven: 1, commentsReceived: 0 }),
      period,
      mine: read,
      mineClosed: read,
      others: read,
      earlierMine: unread,
      earlierMineClosed: read,
      earlierOthers: read,
    }),
  );
  expect(tile(html, "Comments received")).not.toContain("Sprint before");
  expect(tile(html, "Reviews given")).toContain("Sprint before: 1");
  expect(html).not.toContain("No comparison");
});

it("says there is no review data for the earlier period when every group's earlier pull requests are unread", () => {
  const html = renderToStaticMarkup(
    createElement(ReviewPanel, {
      now: totals({ reviewsGiven: 2, commentsReceived: 4 }),
      before: totals({ reviewsGiven: 0, commentsReceived: 0 }),
      period,
      mine: read,
      mineClosed: read,
      others: read,
      earlierMine: unread,
      earlierMineClosed: unread,
      earlierOthers: unread,
    }),
  );
  expect(html).toContain("No comparison");
  expect(html).toContain("No review data for the earlier period.");
  expect(html).not.toContain("Sprint before:");
  expect(html).not.toMatch(/[▲▼＝]/);
});

it("says None closed only when the closed pull requests are read, and no data when all are unread", () => {
  const html = renderToStaticMarkup(
    createElement(ReviewPanel, {
      now: totals({ closed: 0 }),
      before: totals({ closed: 0 }),
      period,
      mine: read,
      mineClosed: unread,
      others: read,
    }),
  );
  expect(html).not.toContain("None closed");
  expect(count(html, "No review data")).toBe(2);
});

it("says how many pull requests are unread once in the panel, over own and others together", () => {
  const html = renderToStaticMarkup(
    createElement(ReviewPanel, {
      now: totals({ reviewsGiven: 2 }),
      before: totals({ reviewsGiven: 1 }),
      period,
      mine: { total: 2, unread: 1 },
      others: { total: 3, unread: 0 },
    }),
  );
  expect(count(html, "No review data for 1 of 5 PRs")).toBe(1);
  expect(count(html, "No review data")).toBe(1);
});

it("says 1 PR, not PRs, when the one pull request in the panel is unread", () => {
  const html = renderToStaticMarkup(
    createElement(ReviewPanel, {
      now: totals(),
      before: totals(),
      period,
      mine: unread,
      others: { total: 0, unread: 0 },
    }),
  );
  expect(html).toContain("No review data for 1 of 1 PR<");
});

it("says 1 pull request for one closed, now and in the earlier period", () => {
  const html = render(totals({ closed: 1 }), totals({ closed: 1 }));
  expect(html).toContain("From ready to merged or closed, 1 pull request");
  expect(html).toMatch(/from 1 pull request(?!s)/);
  expect(html).not.toContain("1 pull requests");
  expect(html).toContain("of 1 closed pull request.");
});

it("says 1 day before, not 1 days before, when the earlier period is one day", () => {
  const oneDayBefore = { ...period, before: { start: "2026-01-06", end: "2026-01-06", sprint: null } };
  const html = renderToStaticMarkup(
    createElement(ReviewPanel, { now: totals(), before: totals(), period: oneDayBefore }),
  );
  expect(html).toContain("1 day before: 0");
  expect(html).not.toContain("1 days before");
});

it("does not say day days in the earlier time to close, when the author's hours are zero", () => {
  const html = render(
    totals({ closed: 2, hours: { reviewer: 4, author: 0, checks: 0 }, checksKnown: 2 }),
    totals({ closed: 2, hours: { reviewer: 2, author: 0, checks: 0 }, checksKnown: 2 }),
  );
  expect(html).toContain("reviewer less than a day, author less than a day");
  expect(html).not.toContain("day days");
});

it("says 2 days before for a two-day earlier period", () => {
  const twoDaysBefore = { ...period, before: { start: "2026-01-05", end: "2026-01-06", sprint: null } };
  const html = renderToStaticMarkup(
    createElement(ReviewPanel, { now: totals(), before: totals(), period: twoDaysBefore }),
  );
  expect(html).toContain("2 days before: 0");
});
