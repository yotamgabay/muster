import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { type DoneFlow, finishedIn } from "@/app/flow/shared";
import { Bar, TextLink } from "@/components/charts";
import { ReviewGridTable, WeekColumns } from "@/components/review-charts";
import {
  formatHours,
  NO_COMPARISON,
  NO_COMPARISON_RESYNC,
  NO_EARLIER_DATA,
  NO_EARLIER_TEAM_DATA,
  PARTIAL,
  PARTIAL_RESYNC,
} from "@/components/reviews";
import { type From, SourceMark } from "@/components/source";
import { Empty, figureClass, Info, Initials, labelClass, PageHead, Panel } from "@/components/ui";
import { addDays, dayRange, formatDays, formatSpan, today } from "@/lib/dates";
import { connectedSources, getMode, listPullActivity, loadSnapshot } from "@/lib/db";
import { memberName } from "@/lib/member-name";
import { dist, issueFlows, jiraDays } from "@/lib/metrics";
import {
  allUnread,
  closedCoverageOf,
  coverageOf,
  type PeriodKey,
  pickPeriod,
  type ReviewPage,
  reviewFigures,
  reviewPage,
  teamFigures,
  teamPulls,
} from "@/lib/reviews";
import type { Dist, ReviewFigures, ReviewTotals, Snapshot } from "@/lib/types";

export const metadata: Metadata = { title: "Reviews" };

const PERIODS: [PeriodKey, string][] = [
  ["sprint", "This sprint"],
  ["last", "Last sprint"],
  ["30", "30 days"],
  ["90", "90 days"],
];
const FEW = 5;
/** Where the review time went: the three parts, with their names, colours and the words for the bar. */
const PARTS = [
  ["Reviewer", "waiting for reviewer", "bg-brand", "reviewer"],
  ["Author", "waiting for author", "bg-remote", "author"],
  ["Checks", "failing checks", "bg-accent", "checks"],
] as const;
const REASON = { reviewer: "reviewer", author: "author", checks: "failing checks" } as const;
const REASON_CHIP = { reviewer: "Reviewer", author: "Author", checks: "Checks" } as const;
const REASON_COLOR = { reviewer: "bg-brand", author: "bg-remote", checks: "bg-accent" } as const;

const parsePeriod = (v: string | string[] | undefined): PeriodKey => {
  const key = PERIODS.find(([k]) => k === v)?.[0];
  return key ?? "30";
};

const few = (n: number) => n > 0 && n < FEW;
const fewTitle = (n: number) => `Only ${n}, too few to judge`;
const prs = (n: number) => `${n} PR${n === 1 ? "" : "s"}`;

/** A small grey label: a chip for a state or a small sample. */
function Chip({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span title={title} className="rounded-full bg-sunk px-2 py-0.5 text-xs font-medium text-ink">
      {children}
    </span>
  );
}

/**
 * The change from the earlier period, as an arrow and its size. Figures are compared at `step` (one hour, or one tenth
 * of a day for tickets), so a figure that rounds the same reads as "＝". Nothing shows without an earlier figure.
 */
function Change({
  now,
  prev,
  step,
  unit,
}: {
  now: number | null;
  prev: number | null;
  step: number;
  unit: "hours" | "days";
}) {
  if (now === null || prev === null) return null;
  const diff = Math.round(now / step) - Math.round(prev / step);
  if (diff === 0) {
    return (
      <span title="same as before" className="text-lg font-medium text-dim">
        <span aria-hidden>＝</span>
        <span className="sr-only">same as before</span>
      </span>
    );
  }
  const faster = diff < 0;
  const size = Math.abs(diff) * step;
  const amount = unit === "days" ? formatDays(size / 24) : formatHours(size);
  const text = `${amount} ${faster ? "faster" : "slower"} than before`;
  return (
    <span title={text} className={`text-lg font-medium tabular-nums ${faster ? "text-brand" : "text-accent"}`}>
      <span aria-hidden>
        {faster ? "▼" : "▲"} {amount}
      </span>
      <span className="sr-only">{text}</span>
    </span>
  );
}

/** How many figures a tile rests on, in words, with the too-few chip. */
function Sample({ n, unit }: { n: number; unit: "PRs" | "tickets" }) {
  const text =
    n === 0 ? (unit === "PRs" ? "No pull requests" : "No tickets") : `${n} ${n === 1 ? unit.slice(0, -1) : unit}`;
  return (
    <>
      {text}
      {few(n) && <Chip title={fewTitle(n)}>Too few</Chip>}
    </>
  );
}

/** One big figure with its change, its sample, and the weekly columns beneath. */
function Tile({
  label,
  from,
  info,
  value,
  change,
  sample,
  chart,
}: {
  label: string;
  from: From;
  info: ReactNode;
  value: string;
  change: ReactNode;
  sample: ReactNode;
  chart: ReactNode;
}) {
  return (
    <Panel
      title={
        <>
          {label}
          <SourceMark from={from} large />
        </>
      }
      actions={<Info>{info}</Info>}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className={`text-4xl ${figureClass}`}>{value}</p>
        {change}
      </div>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm tabular-nums text-dim">{sample}</p>
      <div className="mt-5">{chart}</div>
    </Panel>
  );
}

/** One line of the time split: days per pull request, and its share of all the hours. */
function share(hours: number, total: number, closed: number) {
  return {
    perPull: closed === 0 ? null : hours / closed / 24,
    pct: total === 0 ? null : Math.round((hours / total) * 100),
  };
}

/** No review, comment, answered or unanswered request in these figures: the People table has nothing to show. */
const nothingCounted = (rows: ReviewFigures[]) =>
  rows.every((r) => !r.reviewsGiven && !r.commentsGiven && !r.response.n && !r.unanswered);

/** The Reviews page: GitHub review figures and Jira ticket times for a period, against the earlier one. */
export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const requested = parsePeriod((await searchParams).period);
  const s: Snapshot = loadSnapshot();
  // The same connection test as Settings and the person page. Sample data always shows;
  // otherwise stored GitHub data counts only while GitHub is connected.
  const connected = connectedSources().includes("github");
  const activity = getMode() === "demo" || connected ? listPullActivity() : [];
  const now = new Date();
  const period = pickPeriod(s, now, requested);
  const available = (k: PeriodKey) => pickPeriod(s, now, k).key === k;
  const hasLogin = s.members.some((m) => m.active && m.githubLogin);
  const sprintName = period.sprint ?? "";
  const periodName =
    period.key === "30" || period.key === "90"
      ? `Last ${period.key} days`
      : /sprint/i.test(sprintName)
        ? sprintName
        : `Sprint ${sprintName}`;
  const dates = formatSpan(period.start, period.end);

  const head = (
    <PageHead
      title="Reviews"
      mark={<SourceMark from="both" large />}
      info={<Info>Working time leaves out weekends, holidays and days off.</Info>}
      sub={`${periodName}, ${dates}`}
      actions={
        <nav aria-label="Period" className="flex flex-wrap gap-1 rounded-lg border border-line bg-panel p-1">
          {PERIODS.map(([k, label]) =>
            available(k) ? (
              <Link
                key={k}
                href={`/reviews/figures?period=${k}`}
                aria-current={k === period.key ? "true" : undefined}
                className={`flex min-h-9 items-center rounded px-3 font-medium ${k === period.key ? "bg-brand text-on-brand" : "text-dim hover:text-ink"}`}
              >
                {label}
              </Link>
            ) : (
              <span key={k} className="flex min-h-9 items-center px-3 font-medium text-dim">
                {label}
              </span>
            ),
          )}
        </nav>
      }
    />
  );

  if (!activity.length) {
    return (
      <>
        {head}
        <Empty title={connected ? "No review data from GitHub yet" : "GitHub is not connected"}>
          <TextLink href="/settings">
            {connected ? "Sync GitHub in Settings" : "Connect GitHub and sync in Settings"}
          </TextLink>
        </Empty>
      </>
    );
  }
  if (!hasLogin) {
    return (
      <>
        {head}
        <Empty title="No GitHub accounts linked">
          <TextLink href="/team/manage">Link their GitHub logins</TextLink>
        </Empty>
      </>
    );
  }

  // Team pull requests with no activity read: when all of them are, the GitHub figures say so instead of zeros.
  const isTeam = teamPulls(s);
  const teamUnread = coverageOf(s, activity, period.start, period.end, isTeam);
  const teamGone = allUnread(teamUnread);
  // The closing figures count only the pull requests closed (or merged) in the period, so those can be unread alone.
  const closedGone = allUnread(closedCoverageOf(s, activity, period.start, period.end, isTeam));
  const mergedGone = allUnread(closedCoverageOf(s, activity, period.start, period.end, isTeam, true));
  // An earlier period with no activity read at all would compare against false zeros, so it is left out.
  const earlierGone = allUnread(coverageOf(s, activity, period.before.start, period.before.end, isTeam));
  const figures = reviewFigures(s, activity, period.start, period.end);
  // The People table also counts outsiders' pull requests, so it is hidden only when nothing was counted at all.
  const peopleGone = teamGone && nothingCounted(figures);
  const earlier = period.comparable ? reviewFigures(s, activity, period.before.start, period.before.end) : null;
  const earlierPage = earlier ? reviewPage(s, activity, period.before.start, period.before.end, now) : null;
  // The earlier period can still count team figures on pull requests closed before it, so it is compared with them.
  const teamIds = new Set(s.pulls.filter(isTeam).map((p) => p.id));
  const teamActivity = activity.filter((a) => teamIds.has(a.pullId));
  const teamCounted =
    earlierPage !== null &&
    (earlierPage.speed.firstReview.n > 0 ||
      !nothingCounted(reviewFigures(s, teamActivity, period.before.start, period.before.end)));
  const before = earlierGone && !teamCounted ? null : earlier;
  const peopleBefore = earlier && earlierGone && nothingCounted(earlier) ? null : earlier;
  const totals = teamFigures(figures);
  const beforeTotals = before ? teamFigures(before) : null;
  const page: ReviewPage = reviewPage(s, activity, period.start, period.end, now);
  const prevPage = before ? earlierPage : null;
  // The first review can be on a pull request closed before the period, which the coverage leaves out.
  const firstGone = teamGone && page.speed.firstReview.n === 0;
  const note = period.partial
    ? period.resync
      ? PARTIAL_RESYNC
      : PARTIAL
    : before
      ? null
      : earlierGone && period.comparable
        ? peopleBefore
          ? NO_EARLIER_TEAM_DATA
          : NO_EARLIER_DATA
        : period.resync
          ? NO_COMPARISON_RESYNC
          : NO_COMPARISON;
  const noData = <p className="text-dim">No review data</p>;

  // Jira tickets: only active members' tickets count, and the history kept may not reach back far enough.
  const kept = jiraDays(s.settings);
  const todayDay = today();
  const active = new Set(s.members.filter((m) => m.active).map((m) => m.id));
  const flows = issueFlows(s, now).filter((f) => f.memberId !== null && active.has(f.memberId));
  const ticketsPartial = dayRange(period.start, todayDay).length > kept;
  const ticketsComparable = dayRange(period.before.start, todayDay).length <= kept;
  /** Median working time from dev start to done, in hours, so the same figure reads as days in the tile. */
  const ticketHours = (xs: DoneFlow[]): Dist => dist(xs.map((f) => (f.cycleDays === null ? null : f.cycleDays * 24)));
  const tickets = ticketHours(finishedIn(flows, period.start, period.end));
  const ticketsPrev = ticketsComparable ? ticketHours(finishedIn(flows, period.before.start, period.before.end)) : null;
  // Weeks older than the Jira history kept are unknown, not empty, so they get no column.
  const jiraOldest = addDays(todayDay, 1 - kept);
  const ticketWeeks = page.weekly
    .filter((w) => addDays(w.weekStart, 6) >= jiraOldest)
    .map((w) => {
      const end = addDays(w.weekStart, 6);
      let last = period.end;
      if (end < last) last = end;
      return { weekStart: w.weekStart, d: ticketHours(finishedIn(flows, w.weekStart, last)) };
    });

  return (
    <>
      {head}
      {note && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <Chip>{period.partial ? "Partial data" : "No comparison"}</Chip>
          <Info>{note}</Info>
          {period.resync && <TextLink href="/settings">Sync GitHub again</TextLink>}
        </div>
      )}
      {teamUnread.unread > 0 && (!teamGone || !peopleGone || page.grid.authors.length > 0) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <Chip>{`No review data for ${teamUnread.unread} of ${prs(teamUnread.total)}`}</Chip>
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="grid gap-4 md:grid-cols-3 xl:col-span-2">
          <Tile
            label="First review"
            from="github"
            info="Median working time from a pull request being ready to its first review by someone else. Self-reviews and reviews made while still a draft are not counted."
            value={firstGone ? "–" : formatHours(page.speed.firstReview.median)}
            change={
              firstGone ? null : (
                <Change
                  now={page.speed.firstReview.median}
                  prev={prevPage?.speed.firstReview.median ?? null}
                  step={1}
                  unit="hours"
                />
              )
            }
            sample={firstGone ? "No review data" : <Sample n={page.speed.firstReview.n} unit="PRs" />}
            chart={
              // With no review read, its weekly columns would read as "no pull requests".
              firstGone ? null : (
                <WeekColumns
                  weeks={page.weekly.map((w) => ({ weekStart: w.weekStart, d: w.firstReview }))}
                  what="to first review"
                  color="bg-brand"
                  noun="pull request"
                />
              )
            }
          />
          <Tile
            label="In review"
            from="github"
            info="Median working time from a pull request being ready to its merge, for pull requests merged in this period."
            value={mergedGone ? "–" : formatHours(page.speed.merge.median)}
            change={
              mergedGone ? null : (
                <Change
                  now={page.speed.merge.median}
                  prev={prevPage?.speed.merge.median ?? null}
                  step={1}
                  unit="hours"
                />
              )
            }
            sample={mergedGone ? "No review data" : <Sample n={page.speed.merge.n} unit="PRs" />}
            chart={
              mergedGone ? null : (
                <WeekColumns
                  weeks={page.weekly.map((w) => ({ weekStart: w.weekStart, d: w.merge }))}
                  what="to merge"
                  color="bg-review"
                  noun="pull request"
                />
              )
            }
          />
          <Tile
            label="Per ticket"
            from="jira"
            info="Median working time from a ticket moving into development until it is done, for tickets finished in this period by active members."
            value={formatDays(tickets.median === null ? null : tickets.median / 24)}
            change={
              ticketsComparable ? (
                <Change now={tickets.median} prev={ticketsPrev?.median ?? null} step={2.4} unit="days" />
              ) : null
            }
            sample={
              <>
                <Sample n={tickets.n} unit="tickets" />
                {ticketsPartial && (
                  <Chip title="The Jira history kept in Settings does not reach the start of this period">Partial</Chip>
                )}
              </>
            }
            chart={
              <WeekColumns
                weeks={ticketWeeks}
                what="from dev start to done"
                color="bg-remote"
                noun="ticket"
                format={(h) => `${(h / 24).toFixed(1)}d`}
              />
            }
          />
        </div>

        <Panel
          title={
            <>
              Where the time goes
              <SourceMark from="github" large />
            </>
          }
          actions={
            totals.closed > 0 ? (
              <Info>
                Working time on closed pull requests, by who each waited for. Checks known for {totals.checksKnown} of{" "}
                {totals.closed}. Changes requested on {totals.pullsWithChanges}.
              </Info>
            ) : undefined
          }
          className="xl:col-span-2"
        >
          {closedGone ? noData : <WhereTime totals={totals} before={beforeTotals} />}
        </Panel>

        <Panel
          title={
            <>
              People
              <SourceMark from="github" large />
            </>
          }
          actions={<Info>Response: median from review request to first review, then how many were answered.</Info>}
          className="xl:col-span-2"
        >
          {peopleGone ? (
            noData
          ) : (
            <PeopleTable
              figures={figures}
              before={peopleBefore}
              names={new Map(s.members.map((m) => [m.id, memberName(m, s.members)]))}
            />
          )}
        </Panel>

        <Panel
          title={
            <>
              Who reviews whom
              <SourceMark from="github" large />
            </>
          }
          actions={
            <Info>Distinct pull requests, without self-reviews. A ring marks an author&apos;s only reviewer.</Info>
          }
          className="xl:col-span-2"
        >
          {teamGone && page.grid.authors.length === 0 ? (
            noData
          ) : page.grid.authors.length ? (
            <ReviewGridTable grid={page.grid} />
          ) : (
            <p className="text-dim">None reviewed</p>
          )}
        </Panel>

        <Panel
          title={
            <>
              By size
              <SourceMark from="github" large />
            </>
          }
          actions={<Info>Median working time from ready to merge, by size of the change.</Info>}
          className="xl:col-span-2"
        >
          {mergedGone ? noData : <SizesChart page={page} />}
        </Panel>

        <Panel
          title={
            <>
              Slowest
              <SourceMark from="both" large />
            </>
          }
          actions={<Info>Working time from ready to closed.</Info>}
          className="xl:col-span-2"
        >
          {closedGone ? noData : <Slowest page={page} />}
        </Panel>
      </div>
    </>
  );
}

function WhereTime({ totals, before }: { totals: ReviewTotals; before: ReviewTotals | null }) {
  if (totals.closed === 0) return <p className="text-dim">None closed</p>;
  const h = totals.hours;
  const sum = h.reviewer + h.author + h.checks;
  // With no check result known, failing checks are "not known", never shown as zero.
  const checksKnown = totals.checksKnown > 0;
  const beforeChecksKnown = before !== null && before.checksKnown > 0;
  const beforeSum = before ? before.hours.reviewer + before.hours.author + before.hours.checks : 0;
  const text = `Team time on ${prs(totals.closed)}: ${PARTS.map(([, phrase, , k]) =>
    k === "checks" && !checksKnown ? "failing checks not known" : `${phrase} ${Math.round((h[k] / (sum || 1)) * 100)}%`,
  ).join(", ")}`;
  return (
    <>
      <Bar
        className="h-8"
        max={sum}
        label={text}
        segments={PARTS.map(([name, , color, k]) => ({
          value: h[k],
          color,
          title:
            k === "checks" && !checksKnown
              ? `${name}: not known`
              : `${name}: ${formatDays(share(h[k], sum, totals.closed).perPull)} per pull request`,
        }))}
      />
      <p className="mt-2 flex flex-wrap items-center gap-2 text-sm tabular-nums text-dim">
        {prs(totals.closed)} closed
        {few(totals.closed) && <Chip title={fewTitle(totals.closed)}>Too few</Chip>}
      </p>
      <ul className="mt-5 grid gap-4 sm:grid-cols-3">
        {PARTS.map(([name, , color, k]) => {
          const now = share(h[k], sum, totals.closed);
          const prev = before ? share(before.hours[k], beforeSum, before.closed) : null;
          const unknown = k === "checks" && !checksKnown;
          return (
            <li key={k} className="grid content-start gap-1">
              <p className="flex items-center gap-2 text-sm text-dim">
                <span aria-hidden className={`size-2.5 rounded-sm ${color}`} />
                {name}
              </p>
              {unknown ? (
                <p className={`text-3xl ${figureClass}`}>Not known</p>
              ) : (
                <>
                  <p className={`text-3xl ${figureClass}`}>{now.pct === null ? "–" : `${now.pct}%`}</p>
                  <p className="text-sm tabular-nums">{formatDays(now.perPull)} / PR</p>
                </>
              )}
              {prev && prev.pct !== null && !(k === "checks" && !beforeChecksKnown) && (
                <p className="text-sm tabular-nums text-dim">was {prev.pct}%</p>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function PeopleTable({
  figures,
  before,
  names,
}: {
  figures: ReviewFigures[];
  before: ReviewFigures[] | null;
  names: Map<number, string>;
}) {
  const head = ["Reviews", "Response", "Comments", "Unanswered"];
  const most = Math.max(0, ...figures.map((r) => r.reviewsGiven));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-start">
        <thead className={labelClass}>
          <tr>
            <th scope="col" className="py-2 pe-4">
              Person
            </th>
            {head.map((h) => (
              <th key={h} scope="col" className="py-2 pe-4">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {figures.map((r) => {
            const p = before?.find((x) => x.memberId === r.memberId) ?? null;
            const name = names.get(r.memberId) ?? r.githubLogin;
            return (
              <tr key={r.memberId} className="align-middle">
                <td className="whitespace-nowrap py-2 pe-4">
                  <div className="flex items-center gap-3">
                    <Initials name={name} />
                    <Link href={`/people/${r.memberId}`} className="font-medium hover:underline">
                      {name}
                    </Link>
                  </div>
                </td>
                <td className="whitespace-nowrap py-2 pe-4" title={p ? `before ${p.reviewsGiven}` : undefined}>
                  <span className="flex items-center gap-2 tabular-nums">
                    <span className="w-6 text-end font-medium">{r.reviewsGiven}</span>
                    <Bar
                      className="h-2 w-24"
                      max={most}
                      label={`${prs(r.reviewsGiven)} reviewed`}
                      segments={[{ value: r.reviewsGiven, color: "bg-brand", title: `${r.reviewsGiven} reviewed` }]}
                    />
                  </span>
                </td>
                <td
                  className="whitespace-nowrap py-2 pe-4 tabular-nums"
                  title={p ? `before ${p.response.n === 0 ? "no data" : formatHours(p.response.median)}` : undefined}
                >
                  <span className="font-medium">{formatHours(r.response.median)}</span>
                  <span
                    className="ms-1 text-sm text-dim"
                    title={`${r.response.n} answered${few(r.response.n) ? ", too few to judge" : ""}`}
                  >
                    ·{r.response.n}
                  </span>
                  {few(r.response.n) && (
                    <span className="ms-2">
                      <Chip title={fewTitle(r.response.n)}>Too few</Chip>
                    </span>
                  )}
                </td>
                <td
                  className="whitespace-nowrap py-2 pe-4 font-medium tabular-nums"
                  title={p ? `before ${p.commentsGiven}` : undefined}
                >
                  {r.commentsGiven}
                </td>
                <td
                  className="whitespace-nowrap py-2 pe-4 font-medium tabular-nums"
                  title={p ? `before ${p.unanswered}` : undefined}
                >
                  {r.unanswered}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SizesChart({ page }: { page: ReviewPage }) {
  if (page.sizes.every((z) => z.n === 0)) return <p className="text-dim">None merged</p>;
  const max = Math.max(0, ...page.sizes.map((z) => z.median ?? 0));
  return (
    <ul className="grid gap-3">
      {page.sizes.map((z) => {
        const text =
          z.n === 0 ? `${z.label}: none merged` : `${z.label}: median ${formatHours(z.median)} to merge, ${prs(z.n)}`;
        return (
          <li key={z.label} className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto] items-center gap-x-3">
            <span className="text-sm">{z.label}</span>
            <Bar
              className="h-3"
              max={max}
              label={text}
              segments={[{ value: z.median ?? 0, color: "bg-brand", title: text }]}
            />
            <span className="whitespace-nowrap text-sm tabular-nums">
              {z.n === 0 ? (
                <span className="text-dim">none merged</span>
              ) : (
                <>
                  <strong className="font-medium">{formatHours(z.median)}</strong>
                  <span className="text-dim"> · {z.n}</span>
                </>
              )}
              {few(z.n) && (
                <span className="ms-2">
                  <Chip title={fewTitle(z.n)}>Too few</Chip>
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Slowest({ page }: { page: ReviewPage }) {
  const longest = page.slowest[0];
  if (!longest) return <p className="text-dim">None closed</p>;
  return (
    <div className="overflow-x-auto">
      <ol className="divide-y divide-line">
        {page.slowest.map((x) => {
          const unmerged = x.merged ? "" : ", closed without merge";
          const why = `Mostly waiting for ${REASON[x.reason]}: ${formatHours(x.reasonHours)}${unmerged}`;
          const key = x.issue?.key ?? x.pull.issueKey;
          return (
            <li key={x.pull.id} className="flex min-w-[36rem] items-center gap-3 py-2">
              <span title={x.authorName} className="shrink-0">
                <span className="sr-only">{x.authorName}</span>
                <Initials name={x.authorName} />
              </span>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {key &&
                  (x.issue?.url ? (
                    <a
                      href={x.issue.url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 whitespace-nowrap font-medium underline underline-offset-2"
                    >
                      {x.issue.key}
                    </a>
                  ) : (
                    <span className="shrink-0 whitespace-nowrap text-sm text-dim">{key}</span>
                  ))}
                <a
                  href={x.pull.url}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 flex-1 truncate underline underline-offset-2"
                >
                  <bdi>{x.pull.title}</bdi>
                </a>
              </div>
              <Bar
                className="h-2 w-24 shrink-0 md:w-40"
                max={longest.hours}
                label={why}
                segments={[{ value: x.hours, color: REASON_COLOR[x.reason], title: why }]}
              />
              <span className="w-20 shrink-0 text-end text-sm font-medium tabular-nums">{formatHours(x.hours)}</span>
              <span className="w-20 shrink-0">
                <Chip title={why}>{REASON_CHIP[x.reason]}</Chip>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
