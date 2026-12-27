import Link from "next/link";
import type { ReactNode } from "react";
import { SourceMark } from "@/components/source";
import { Panel } from "@/components/ui";
import { dayRange, formatDay, formatDays } from "@/lib/dates";
import type { ReviewPeriods } from "@/lib/reviews";
import type { ReviewFigures, ReviewTotals } from "@/lib/types";

/** Fewer answers than this, and a figure says it is too few to judge. */
const FEW = 5;
const PARTIAL =
  "These figures are partial: this period starts before the history kept in Settings, so there is no comparison either.";
/** When the last GitHub sync reached less far back than Settings now asks for. */
const PARTIAL_RESYNC =
  "These figures are partial: the last GitHub sync did not reach this far back, so there is no comparison either. Sync GitHub again.";
const NO_COMPARISON_RESYNC =
  "Not enough history to compare with the earlier period: the last GitHub sync did not reach that far back. Sync GitHub again.";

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
/** Average working days per closed pull request: hours in total over the count, then over 24. */
const perPull = (hours: number, closed: number) => (closed === 0 ? null : hours / closed / 24);
/** Failing checks per pull request; null when no check result is known, so it is not shown as zero. */
const checksPerPull = (r: ReviewTotals) => (r.checksKnown === 0 ? null : perPull(r.hours.checks, r.closed));
/** The three averages in words, for the earlier period. */
const timeText = (r: ReviewTotals) =>
  `reviewer ${daysOnly(perPull(r.hours.reviewer, r.closed))} days, author ${daysOnly(perPull(r.hours.author, r.closed))} days, checks ${formatDays(checksPerPull(r))}, from ${r.closed} pull requests`;
/** Time to close says what it counts, and what is missing from it. */
function closeExtra(now: ReviewTotals): string | undefined {
  if (now.closed === 0) return undefined;
  const notes = [
    now.closed < FEW ? few(now.closed) : undefined,
    now.checksKnown < now.closed ? `Check results known for ${now.checksKnown} of ${now.closed}` : undefined,
  ].filter((x): x is string => x !== undefined);
  return notes.length ? notes.join(". ") : undefined;
}
const answeredText = (n: number) => (n === 0 ? "No requests answered" : `${n} answered${few(n) ? ", too few" : ""}`);

function earlierLabel(p: ReviewPeriods): string {
  if (p.before.sprint) return "Sprint before";
  return `${dayRange(p.before.start, p.before.end).length} days before`;
}

function periodNote(p: ReviewPeriods): string {
  const dates = `${formatDay(p.start)} to ${formatDay(p.end)}`;
  if (!p.sprint) return `Last 30 days, ${dates}`;
  const name = /sprint/i.test(p.sprint) ? p.sprint : `Sprint ${p.sprint}`;
  return `${name}, ${dates}`;
}

function Row({
  label,
  value,
  what,
  extra,
  earlier,
  children,
}: {
  label: string;
  value?: string;
  what: string;
  extra?: string;
  /** The earlier period's figure, already worded; null when there is none to show. */
  earlier: string | null;
  children?: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-3">
      <span className="font-medium">{label}</span>
      {value !== undefined && <span className="text-3xl font-medium tabular-nums">{value}</span>}
      <span className="col-span-2 text-sm text-dim">
        {what}
        {extra && (
          <>
            . <strong className="font-medium text-ink">{extra}</strong>
          </>
        )}
      </span>
      {children}
      {earlier && <span className="col-span-2 text-sm text-dim">{earlier}</span>}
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
}: {
  now: ReviewTotals;
  before: ReviewTotals | null;
  period: ReviewPeriods;
  team?: boolean;
  title?: string;
  actions?: ReactNode;
}) {
  const label = earlierLabel(period);
  const e = (text: (r: ReviewTotals) => string): string | null => (before ? `${label}: ${text(before)}` : null);
  const answered = now.response.n;
  const closed = now.closed;
  const parts = [
    ["Waiting for reviewer", perPull(now.hours.reviewer, closed)],
    ["Waiting for author", perPull(now.hours.author, closed)],
    ["Failing checks", checksPerPull(now)],
  ] as const;

  return (
    <Panel
      title={
        <>
          {title}
          <SourceMark from="github" />
        </>
      }
      note={periodNote(period)}
      actions={actions}
    >
      {period.partial ? (
        <p className="mb-2 text-sm text-dim">{period.resync ? PARTIAL_RESYNC : PARTIAL}</p>
      ) : (
        !before && (
          <p className="mb-2 text-sm text-dim">
            {period.resync ? NO_COMPARISON_RESYNC : "Not enough history to compare with the earlier period."}
          </p>
        )
      )}
      <ul className="divide-y divide-line">
        <Row
          label="Reviews given"
          value={String(now.reviewsGiven)}
          what={
            team ? "Pull requests reviewed, counted once for each reviewer" : "Other people’s pull requests reviewed"
          }
          earlier={e((r) => String(r.reviewsGiven))}
        />
        <Row
          label="Response time (median)"
          value={formatHours(now.response.median)}
          what={
            answered === 0 ? "No requests answered" : `From a review request to the first review, ${answered} answered`
          }
          extra={few(answered)}
          earlier={e((r) =>
            r.response.n === 0 ? "no data" : `${formatHours(r.response.median)}, ${r.response.n} answered`,
          )}
        />
        {team ? (
          <Row
            label="Comments"
            value={String(now.commentsGiven)}
            what="On other people’s pull requests"
            earlier={e((r) => String(r.commentsGiven))}
          />
        ) : (
          <>
            <Row
              label="Comments given"
              value={String(now.commentsGiven)}
              what="On other people’s pull requests"
              earlier={e((r) => String(r.commentsGiven))}
            />
            <Row
              label="Comments received"
              value={String(now.commentsReceived)}
              what="From others, on their own pull requests"
              earlier={e((r) => String(r.commentsReceived))}
            />
          </>
        )}
        <Row
          label="Never answered"
          value={String(now.unanswered)}
          what="Requests in this period with no review, on pull requests now merged or closed"
          earlier={e((r) => String(r.unanswered))}
        />
        <Row
          label="Time to close (average)"
          what={closed === 0 ? "No pull requests closed" : `From ready to merged or closed, ${closed} pull requests`}
          extra={closeExtra(now)}
          earlier={e((r) => (r.closed === 0 ? "no data" : timeText(r)))}
        >
          {closed > 0 && (
            <dl className="col-span-2 grid gap-3 sm:grid-cols-3">
              {parts.map(([name, days]) => (
                <div key={name}>
                  <dt className="text-sm text-dim">{name}</dt>
                  <dd className="text-2xl font-medium tabular-nums">{formatDays(days)}</dd>
                </div>
              ))}
            </dl>
          )}
        </Row>
        <Row
          label="Rounds of changes requested"
          value={String(now.rounds)}
          what={
            closed === 0
              ? "No pull requests closed"
              : `On ${now.pullsWithChanges} of ${closed} closed pull requests. A new round needs a new commit in between`
          }
          extra={few(closed)}
          earlier={e((r) => String(r.rounds))}
        />
      </ul>
      <p className="mt-3 text-sm text-dim">Working time: weekends, holidays and days off are left out.</p>
    </Panel>
  );
}

/** One person's figures for the period, and for the earlier one when it can be compared. */
export interface PersonReviews {
  id: number;
  name: string;
  now: ReviewFigures;
  before: ReviewFigures | null;
}

const Cell = ({ value, sub, before }: { value: string; sub?: string; before: string | null }) => (
  <>
    <span className="text-lg font-medium tabular-nums">{value}</span>
    {sub && <span className="block text-sm text-dim">{sub}</span>}
    {before !== null && <span className="block text-sm text-dim">before {before}</span>}
  </>
);

/** The team's review figures, one row per person in the order given. Nothing is ranked or totalled. */
export function ReviewByPerson({
  people,
  partial = false,
  resync = false,
}: {
  people: PersonReviews[];
  partial?: boolean;
  resync?: boolean;
}) {
  const head = [
    "Reviews given",
    "Response time (median)",
    "Comments given",
    "Comments received",
    "Never answered",
    "Reviewer / author / checks (average, days)",
    "Rounds of changes",
  ];
  return (
    <div className="overflow-x-auto">
      {partial && <p className="mb-3 text-sm text-dim">{resync ? PARTIAL_RESYNC : PARTIAL}</p>}
      <table className="w-full min-w-[48rem] text-left">
        <thead className="text-sm text-dim">
          <tr>
            <th scope="col" className="py-2 pr-4 font-medium">
              Person
            </th>
            {head.map((h) => (
              <th key={h} scope="col" className="py-2 pr-4 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {people.map(({ id, name, now, before }) => {
            const b = (f: (r: ReviewFigures) => string) => (before ? f(before) : null);
            const avg = (r: ReviewFigures) => [
              perPull(r.hours.reviewer, r.closed),
              perPull(r.hours.author, r.closed),
              checksPerPull(r),
            ];
            return (
              <tr key={id} className="align-top">
                <td className="whitespace-nowrap py-3 pr-4">
                  <Link href={`/people/${id}`} className="font-medium hover:underline">
                    {name}
                  </Link>
                </td>
                <td className="py-3 pr-4">
                  <Cell value={String(now.reviewsGiven)} before={b((r) => String(r.reviewsGiven))} />
                </td>
                <td className="py-3 pr-4">
                  <Cell
                    value={formatHours(now.response.median)}
                    sub={answeredText(now.response.n)}
                    before={b((r) =>
                      r.response.n === 0 ? "no data" : `${formatHours(r.response.median)}, ${r.response.n} answered`,
                    )}
                  />
                </td>
                <td className="py-3 pr-4">
                  <Cell value={String(now.commentsGiven)} before={b((r) => String(r.commentsGiven))} />
                </td>
                <td className="py-3 pr-4">
                  <Cell value={String(now.commentsReceived)} before={b((r) => String(r.commentsReceived))} />
                </td>
                <td className="py-3 pr-4">
                  <Cell value={String(now.unanswered)} before={b((r) => String(r.unanswered))} />
                </td>
                <td className="py-3 pr-4">
                  <Cell
                    value={avg(now).map(daysOnly).join(" / ")}
                    sub={
                      now.closed === 0
                        ? "No pull requests closed"
                        : `${now.closed} closed${few(now.closed) ? ", too few" : ""}`
                    }
                    before={b((r) =>
                      r.closed === 0 ? "no data" : `${avg(r).map(daysOnly).join(" / ")}, ${r.closed} closed`,
                    )}
                  />
                </td>
                <td className="py-3 pr-4">
                  <Cell value={String(now.rounds)} before={b((r) => String(r.rounds))} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
