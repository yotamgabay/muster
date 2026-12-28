import type { ReactNode } from "react";
import { SourceMark } from "@/components/source";
import { Chip, figureClass, Info, Note, Panel } from "@/components/ui";
import { dayRange, formatDays, formatSpan } from "@/lib/dates";
import { allUnread, type Coverage, type ReviewPeriods } from "@/lib/reviews";
import type { ReviewTotals } from "@/lib/types";

/** Fewer answers than this, and a figure says it is too few to judge. */
const FEW = 5;
export const PARTIAL =
  "These figures are partial: this period starts before the history kept in Settings, so there is no comparison either.";
/** When the last GitHub sync reached less far back than Settings now asks for. */
export const PARTIAL_RESYNC =
  "These figures are partial: the last GitHub sync did not reach this far back, so there is no comparison either. Sync GitHub again.";
export const NO_COMPARISON = "Not enough history to compare with the earlier period.";
export const NO_COMPARISON_RESYNC =
  "Not enough history to compare with the earlier period: the last GitHub sync did not reach that far back. Sync GitHub again.";
/** History is there, but its pull requests have no activity stored: nothing to compare with. */
export const NO_EARLIER_DATA = "No review data for the earlier period.";
/** Outsiders' pull requests were read in the earlier period, but every team pull request was not. */
export const NO_EARLIER_TEAM_DATA = "No review data for earlier team pull requests.";

/** Hours as words: "under 1 hour", "3 hours", "1 hour", or days from 24 hours up. */
export function formatHours(h: number | null): string {
  if (h === null) return "–";
  if (h < 1) return "under 1 hour";
  if (h < 24) {
    const n = Math.round(h);
    return n === 1 ? "1 hour" : `${n} hours`;
  }
  return formatDays(h / 24);
}

/** A day figure without its unit, for the compact table. */
const daysOnly = (n: number | null) => (n === null ? "–" : formatDays(n).replace(/ days$/, ""));
const few = (n: number) => (n > 0 && n < FEW ? `Only ${n}, too few to judge` : undefined);
const pulls = (n: number) => `${n} pull request${n === 1 ? "" : "s"}`;
/** Average working days per closed pull request: hours in total over the count, then over 24. */
const perPull = (hours: number, closed: number) => (closed === 0 ? null : hours / closed / 24);
/** Failing checks per pull request; null when no check result is known, so it is not shown as zero. */
const checksPerPull = (r: ReviewTotals) => (r.checksKnown === 0 ? null : perPull(r.hours.checks, r.closed));
/** The three averages in words, for the earlier period. */
const timeText = (r: ReviewTotals) =>
  `reviewer ${daysOnly(perPull(r.hours.reviewer, r.closed))} days, author ${daysOnly(perPull(r.hours.author, r.closed))} days, checks ${formatDays(checksPerPull(r))}, from ${pulls(r.closed)}`;
/** Time to close says what is missing from it: the check results not known. */
function closeExtra(now: ReviewTotals): string | undefined {
  if (now.closed === 0 || now.checksKnown >= now.closed) return undefined;
  return `Check results known for ${now.checksKnown} of ${now.closed}`;
}
/** The arrow for one part in days, compared to one decimal; null when either side is missing. */
function dayArrow(now: number | null, before: number | null): string | null {
  if (now === null || before === null) return null;
  const diff = Math.round(now * 10) - Math.round(before * 10);
  return diff > 0 ? "▲" : diff < 0 ? "▼" : "＝";
}
const prs = (n: number) => `${n} PR${n === 1 ? "" : "s"}`;

function earlierLabel(p: ReviewPeriods): string {
  if (p.before.sprint) return "Sprint before";
  const n = dayRange(p.before.start, p.before.end).length;
  return `${n} day${n === 1 ? "" : "s"} before`;
}

function periodNote(p: ReviewPeriods): string {
  const dates = formatSpan(p.start, p.end);
  if (!p.sprint) return `Last 30 days, ${dates}`;
  const name = /sprint/i.test(p.sprint) ? p.sprint : `Sprint ${p.sprint}`;
  return `${name}, ${dates}`;
}

/**
 * One figure as a tile: its name, the figure, a small sample, and how it stood before. Words sit behind the "i" mark.
 * When every pull request behind it is unread and nothing was counted, the figure is replaced by "No review data".
 */
function Row({
  label,
  value,
  sample,
  thin,
  what,
  earlier,
  trend,
  coverage,
  counted,
  wide = false,
  children,
}: {
  label: string;
  value?: string;
  /** The sample in words, under the figure. */
  sample?: string;
  /** The "Too few" chip's title, when the sample is too small to judge. */
  thin?: string;
  what: string;
  /** The earlier period's figure, already worded; null when there is none to show. */
  earlier: string | null;
  /** This period's and the earlier period's raw figures, compared for the arrow. */
  trend?: readonly [number | null, number | null] | null;
  /** The pull requests behind this figure: unread ones are not counted in it. */
  coverage?: Coverage;
  /** How many the figure counted, also on pull requests outside `coverage`. Above zero, it is shown. */
  counted?: number;
  wide?: boolean;
  children?: ReactNode;
}) {
  const missing = coverage !== undefined && allUnread(coverage) && !counted;
  const [now, before] = !missing && trend ? trend : [null, null];
  const step = now === null || before === null ? null : Math.sign(now - before);
  const shownValue = missing ? undefined : value;
  const shownEarlier = missing ? null : earlier;
  const shownSample = missing ? "No review data" : sample;
  const shownThin = missing ? undefined : thin;
  return (
    <li className={`grid content-start gap-1 rounded-lg bg-sunk p-3 ${wide ? "sm:col-span-2 xl:col-span-3" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm text-dim">{label}</span>
        {/* The words behind the mark can state a count, such as "No pull requests closed": not known when unread. */}
        {!missing && <Info>{what}</Info>}
      </div>
      {(shownValue !== undefined || shownEarlier) && (
        <div className="flex flex-wrap items-baseline gap-x-2">
          {shownValue !== undefined && <span className={`text-3xl ${figureClass}`}>{shownValue}</span>}
          {shownEarlier && (
            <span title={shownEarlier} className="text-lg font-medium text-dim">
              {step !== null && <span aria-hidden>{step > 0 ? "▲" : step < 0 ? "▼" : "＝"}</span>}
              <span className="sr-only">{shownEarlier}</span>
            </span>
          )}
        </div>
      )}
      {(shownSample || shownThin) && (
        <p className="flex flex-wrap items-center gap-2 text-sm tabular-nums text-dim">
          {shownSample}
          {shownThin && <Chip title={shownThin}>Too few</Chip>}
        </p>
      )}
      {!missing && children}
    </li>
  );
}

/**
 * GitHub review figures for one period, against the earlier one. `team` gives one comments row instead of two.
 * `before` is null when the earlier period is older than the history kept.
 */
export function ReviewPanel({
  now,
  before,
  period,
  team = false,
  title = "Reviews",
  actions,
  mine,
  mineClosed,
  others,
  earlierMine,
  earlierMineClosed,
  earlierOthers,
}: {
  now: ReviewTotals;
  before: ReviewTotals | null;
  period: ReviewPeriods;
  team?: boolean;
  title?: string;
  actions?: ReactNode;
  /** The person's own pull requests in the period: comments received rest on them. */
  mine?: Coverage;
  /** The person's own pull requests closed in the period: time to close and rounds rest on them. */
  mineClosed?: Coverage;
  /** Everyone else's pull requests in the period: reviews given, response, comments given and never answered. */
  others?: Coverage;
  /** The same three groups in the earlier period. A group with no activity read at all is not compared with. */
  earlierMine?: Coverage;
  earlierMineClosed?: Coverage;
  earlierOthers?: Coverage;
}) {
  const label = earlierLabel(period);
  // An earlier group with all its pull requests unread would compare against false zeros, so its rows get no comparison,
  // unless the earlier period still counted that figure (a review on a pull request closed before the period).
  const usable = (c?: Coverage) => c === undefined || !allUnread(c);
  const compared = (c: Coverage | undefined, count: (r: ReviewTotals) => number) =>
    before && (usable(c) || count(before) > 0) ? before : null;
  const beforeReviews = compared(earlierOthers, (r) => r.reviewsGiven);
  const beforeResponse = compared(earlierOthers, (r) => r.response.n);
  const beforeComments = compared(earlierOthers, (r) => r.commentsGiven);
  const beforeUnanswered = compared(earlierOthers, (r) => r.unanswered);
  const beforeReceived = compared(earlierMine, (r) => r.commentsReceived);
  const beforeMineClosed = usable(earlierMineClosed) ? before : null;
  const earlierUsable = [
    beforeReviews,
    beforeResponse,
    beforeComments,
    beforeUnanswered,
    beforeReceived,
    beforeMineClosed,
  ].some((b) => b !== null);
  const e = (base: ReviewTotals | null, text: (r: ReviewTotals) => string): string | null =>
    base ? `${label}: ${text(base)}` : null;
  /** This period's and the earlier period's raw figure, for the arrow; null without an earlier period. */
  const pair = (base: ReviewTotals | null, get: (r: ReviewTotals) => number | null) =>
    base ? ([get(now), get(base)] as const) : null;
  const answered = now.response.n;
  const closed = now.closed;
  const unreadPulls = [mine, others].reduce((n, c) => n + (c?.unread ?? 0), 0);
  const allPulls = [mine, others].reduce((n, c) => n + (c?.total ?? 0), 0);
  const closeWhat = [
    closed === 0 ? "No pull requests closed" : `From ready to merged or closed, ${pulls(closed)}`,
    closeExtra(now),
  ]
    .filter(Boolean)
    .join(". ");
  const parts = [
    [
      "Waiting for reviewer",
      perPull(now.hours.reviewer, closed),
      beforeMineClosed && perPull(beforeMineClosed.hours.reviewer, beforeMineClosed.closed),
    ],
    [
      "Waiting for author",
      perPull(now.hours.author, closed),
      beforeMineClosed && perPull(beforeMineClosed.hours.author, beforeMineClosed.closed),
    ],
    ["Failing checks", checksPerPull(now), beforeMineClosed && checksPerPull(beforeMineClosed)],
  ] as const;
  // Hours to the earlier period's median: a figure that rounds the same to words reads as "＝".
  const responseMedian = pair(beforeResponse, (r) => r.response.median);
  const sameHours =
    responseMedian !== null &&
    responseMedian[0] !== null &&
    responseMedian[1] !== null &&
    formatHours(responseMedian[0]) === formatHours(responseMedian[1]);

  return (
    <Panel
      title={
        <>
          {title}
          <SourceMark from="github" />
        </>
      }
      note={periodNote(period)}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {period.partial ? (
            <Note label="Partial data">{period.resync ? PARTIAL_RESYNC : PARTIAL}</Note>
          ) : (
            !earlierUsable && (
              <Note label="No comparison">
                {before && period.comparable ? NO_EARLIER_DATA : period.resync ? NO_COMPARISON_RESYNC : NO_COMPARISON}
              </Note>
            )
          )}
          {unreadPulls > 0 && <Chip>{`No review data for ${unreadPulls} of ${prs(allPulls)}`}</Chip>}
          <Info>Working time: weekends, holidays and days off are left out.</Info>
          {actions}
        </div>
      }
    >
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Row
          label="Reviews given"
          value={String(now.reviewsGiven)}
          what={
            team ? "Pull requests reviewed, counted once for each reviewer" : "Other people’s pull requests reviewed"
          }
          trend={pair(beforeReviews, (r) => r.reviewsGiven)}
          earlier={e(beforeReviews, (r) => String(r.reviewsGiven))}
          coverage={others}
          counted={now.reviewsGiven}
        />
        <Row
          label="Response time (median)"
          value={formatHours(now.response.median)}
          sample={answered === 0 ? "None answered" : `${answered} answered`}
          thin={few(answered)}
          what={
            answered === 0 ? "No requests answered" : `From a review request to the first review, ${answered} answered`
          }
          trend={sameHours ? [0, 0] : responseMedian}
          earlier={e(beforeResponse, (r) =>
            r.response.n === 0 ? "no data" : `${formatHours(r.response.median)}, ${r.response.n} answered`,
          )}
          coverage={others}
          counted={now.response.n}
        />
        {team ? (
          <Row
            label="Comments"
            value={String(now.commentsGiven)}
            what="On other people’s pull requests"
            trend={pair(beforeComments, (r) => r.commentsGiven)}
            earlier={e(beforeComments, (r) => String(r.commentsGiven))}
            coverage={others}
            counted={now.commentsGiven}
          />
        ) : (
          <>
            <Row
              label="Comments given"
              value={String(now.commentsGiven)}
              what="On other people’s pull requests"
              trend={pair(beforeComments, (r) => r.commentsGiven)}
              earlier={e(beforeComments, (r) => String(r.commentsGiven))}
              coverage={others}
              counted={now.commentsGiven}
            />
            <Row
              label="Comments received"
              value={String(now.commentsReceived)}
              what="From others, on their own pull requests"
              trend={pair(beforeReceived, (r) => r.commentsReceived)}
              earlier={e(beforeReceived, (r) => String(r.commentsReceived))}
              coverage={mine}
              counted={now.commentsReceived}
            />
          </>
        )}
        <Row
          label="Never answered"
          value={String(now.unanswered)}
          what="Requests in this period with no review, on pull requests now merged or closed"
          trend={pair(beforeUnanswered, (r) => r.unanswered)}
          earlier={e(beforeUnanswered, (r) => String(r.unanswered))}
          coverage={others}
          counted={now.unanswered}
        />
        <Row
          label="Time to close (average)"
          sample={closed === 0 ? "None closed" : prs(closed)}
          thin={few(closed)}
          what={closeWhat}
          earlier={e(beforeMineClosed, (r) => (r.closed === 0 ? "no data" : timeText(r)))}
          coverage={mineClosed}
          wide
        >
          {closed > 0 && (
            <dl className="mt-2 grid gap-3 sm:grid-cols-3">
              {parts.map(([name, days, earlierDays]) => (
                <div key={name}>
                  <dt className="text-sm text-dim">{name}</dt>
                  <dd className={`text-2xl ${figureClass}`}>
                    {formatDays(days)}
                    {dayArrow(days, earlierDays) && (
                      <span aria-hidden className="ml-2 text-lg text-dim">
                        {dayArrow(days, earlierDays)}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Row>
        <Row
          label="Rounds of changes requested"
          value={String(now.rounds)}
          sample={closed === 0 ? "None closed" : prs(closed)}
          thin={few(closed)}
          what={
            closed === 0
              ? "No pull requests closed"
              : `On ${now.pullsWithChanges} of ${closed} closed pull request${closed === 1 ? "" : "s"}. A new round needs a new commit in between`
          }
          trend={pair(beforeMineClosed, (r) => r.rounds)}
          earlier={e(beforeMineClosed, (r) => String(r.rounds))}
          coverage={mineClosed}
        />
      </ul>
    </Panel>
  );
}
