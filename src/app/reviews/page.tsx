import type { Metadata } from "next";
import Link from "next/link";
import { Bar, Legend, TextLink } from "@/components/charts";
import { ReviewGridTable, WeekColumns } from "@/components/review-charts";
import { formatHours, NO_COMPARISON, NO_COMPARISON_RESYNC, PARTIAL, PARTIAL_RESYNC } from "@/components/reviews";
import { SourceMark } from "@/components/source";
import { Empty, Initials, PageHead, Panel } from "@/components/ui";
import { formatDay, formatDays } from "@/lib/dates";
import { listPullActivity, loadSnapshot } from "@/lib/db";
import { type PeriodKey, pickPeriod, type ReviewPage, reviewFigures, reviewPage, teamFigures } from "@/lib/reviews";
import type { Dist, ReviewFigures, ReviewTotals, Snapshot } from "@/lib/types";

export const metadata: Metadata = { title: "Reviews" };

const PERIODS: [PeriodKey, string][] = [
  ["sprint", "This sprint"],
  ["last", "Last sprint"],
  ["30", "30 days"],
  ["90", "90 days"],
];
const FEW = 5;
const REASON = { reviewer: "reviewer", author: "author", checks: "failing checks" } as const;

const parsePeriod = (v: string | string[] | undefined): PeriodKey => {
  const key = PERIODS.find(([k]) => k === v)?.[0];
  return key ?? "30";
};

/** Pull requests in words, with the one-too-few warning. */
const countText = (n: number) => `${n} pull request${n === 1 ? "" : "s"}`;
const few = (n: number) => (n > 0 && n < FEW ? `Only ${n}, too few to judge` : null);

/** Median change against the earlier period, in words. */
function changeText(now: Dist, prev: Dist | null): string {
  if (!prev || prev.median === null || now.median === null) return "no earlier data";
  const diff = now.median - prev.median;
  if (Math.round(Math.abs(diff)) === 0) return "same as before";
  return `${formatHours(Math.abs(diff))} ${diff < 0 ? "faster" : "slower"} than before`;
}

function Speed({ label, d, prev }: { label: string; d: Dist; prev: Dist | null }) {
  return (
    <div>
      <p className="text-sm text-dim">{label}</p>
      <p className="text-3xl font-medium tabular-nums">{formatHours(d.median)}</p>
      <p className="text-sm text-dim">
        {d.n === 0 ? "No pull requests in this period" : `Median of ${countText(d.n)}`}
        {few(d.n) && (
          <>
            . <strong className="font-medium text-ink">{few(d.n)}</strong>
          </>
        )}
      </p>
      <p className="text-sm">
        <strong className="font-medium">{changeText(d, prev)}</strong>
        {prev && <span className="text-dim"> · before: {formatHours(prev.median)}</span>}
      </p>
    </div>
  );
}

/** One line of the time split: days per pull request, and its share of all the hours. */
function share(hours: number, total: number, closed: number) {
  return {
    perPull: closed === 0 ? null : hours / closed / 24,
    pct: total === 0 ? null : Math.round((hours / total) * 100),
  };
}

/** The Reviews page: GitHub review figures for a period, against the earlier one. */
export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const requested = parsePeriod((await searchParams).period);
  const s: Snapshot = loadSnapshot();
  const activity = listPullActivity();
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
  const dates = `${formatDay(period.start)} to ${formatDay(period.end)}`;

  const head = (
    <PageHead
      title="Reviews"
      mark={<SourceMark from="both" large />}
      sub={`${periodName}, ${dates}. Times are in working time.`}
      actions={
        <nav aria-label="Period" className="flex flex-wrap gap-1 rounded-md bg-panel p-1">
          {PERIODS.map(([k, label]) =>
            available(k) ? (
              <Link
                key={k}
                href={`/reviews?period=${k}`}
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
    const connected = s.settings.githubRepos.length > 0;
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
          <TextLink href="/team/manage">Link their GitHub logins</TextLink> to see team reviews.
        </Empty>
      </>
    );
  }

  const figures = reviewFigures(s, activity, period.start, period.end);
  const before = period.comparable ? reviewFigures(s, activity, period.before.start, period.before.end) : null;
  const totals = teamFigures(figures);
  const beforeTotals = before ? teamFigures(before) : null;
  const page: ReviewPage = reviewPage(s, activity, period.start, period.end, now);
  const prevPage = before ? reviewPage(s, activity, period.before.start, period.before.end, now) : null;
  const note = period.partial
    ? period.resync
      ? PARTIAL_RESYNC
      : PARTIAL
    : before
      ? null
      : period.resync
        ? NO_COMPARISON_RESYNC
        : NO_COMPARISON;

  return (
    <>
      {head}
      {note && <p className="mb-3 text-sm text-dim">{note}</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          title={
            <>
              How fast is review?
              <SourceMark from="github" large />
            </>
          }
          note="Median working time from a pull request being ready to its first review by someone else, and to its merge."
          className="xl:col-span-2"
        >
          <div className="grid gap-6 sm:grid-cols-2">
            <Speed label="Time to first review" d={page.speed.firstReview} prev={prevPage?.speed.firstReview ?? null} />
            <Speed label="Time to merge" d={page.speed.merge} prev={prevPage?.speed.merge ?? null} />
          </div>
          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-medium">Median time to first review, by week</h3>
              <WeekColumns weeks={page.weekly} pick={(w) => w.firstReview} what="to first review" color="bg-brand" />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-medium">Median time to merge, by week</h3>
              <WeekColumns weeks={page.weekly} pick={(w) => w.merge} what="to merge" color="bg-review" />
            </div>
          </div>
        </Panel>

        <Panel
          title={
            <>
              Where does the time go?
              <SourceMark from="github" large />
            </>
          }
          note="Working time on closed pull requests, split by who the pull request waited for."
          className="xl:col-span-2"
        >
          <WhereTime totals={totals} before={beforeTotals} />
        </Panel>

        <Panel
          title={
            <>
              Who is carrying review?
              <SourceMark from="github" large />
            </>
          }
          note="Listed by name. Nothing is ranked."
          className="xl:col-span-2"
        >
          <PeopleTable figures={figures} before={before} names={new Map(s.members.map((m) => [m.id, m.name]))} />
        </Panel>

        <Panel
          title={
            <>
              Who reviews whose work?
              <SourceMark from="github" large />
            </>
          }
          note="Distinct pull requests, by author and reviewer. Self-reviews are not counted."
          className="xl:col-span-2"
        >
          {page.grid.authors.length ? (
            <ReviewGridTable grid={page.grid} />
          ) : (
            <p className="text-dim">No pull requests were reviewed in this period.</p>
          )}
        </Panel>

        <Panel
          title={
            <>
              Are big pull requests slow?
              <SourceMark from="github" large />
            </>
          }
          note="Median working time from ready to merge, by size of the change."
          className="xl:col-span-2"
        >
          <SizesChart page={page} />
        </Panel>

        <Panel
          title={
            <>
              What took longest, and why?
              <SourceMark from="both" large />
            </>
          }
          note="Closed in this period, longest first. Working time from ready to closed."
          className="xl:col-span-2"
        >
          <Slowest page={page} />
        </Panel>
      </div>
    </>
  );
}

function WhereTime({ totals, before }: { totals: ReviewTotals; before: ReviewTotals | null }) {
  if (totals.closed === 0) return <p className="text-dim">No pull requests closed in this period.</p>;
  const h = totals.hours;
  const sum = h.reviewer + h.author + h.checks;
  // With no check result known, failing checks are "not known", never shown as zero.
  const checksKnown = totals.checksKnown > 0;
  const beforeChecksKnown = before !== null && before.checksKnown > 0;
  const parts = [
    ["Waiting for reviewer", "bg-brand", "reviewer"],
    ["Waiting for author", "bg-remote", "author"],
    ["Failing checks", "bg-accent", "checks"],
  ] as const;
  const text = `Team time on ${countText(totals.closed)}: ${parts
    .map(([name, , k]) =>
      k === "checks" && !checksKnown
        ? "failing checks not known"
        : `${name.toLowerCase()} ${Math.round((h[k] / (sum || 1)) * 100)}%`,
    )
    .join(", ")}`;
  return (
    <>
      <Legend items={parts.map(([name, color]): [string, string] => [`size-3 rounded-sm ${color}`, name])} />
      <Bar
        className="h-6"
        max={sum}
        label={text}
        segments={parts.map(([name, color, k]) => ({
          value: h[k],
          color,
          title:
            k === "checks" && !checksKnown
              ? `${name}: not known`
              : `${name}: ${formatDays(share(h[k], sum, totals.closed).perPull)} per pull request`,
        }))}
      />
      <ul className="mt-4 grid gap-3 sm:grid-cols-3">
        {parts.map(([name, , k]) => {
          const now = share(h[k], sum, totals.closed);
          const prev = before
            ? share(before.hours[k], before.hours.reviewer + before.hours.author + before.hours.checks, before.closed)
            : null;
          return (
            <li key={k}>
              <p className="text-sm text-dim">{name}</p>
              {k === "checks" && !checksKnown ? (
                <p className="text-2xl font-medium">Not known</p>
              ) : (
                <>
                  <p className="text-2xl font-medium tabular-nums">
                    {formatDays(now.perPull)} <span className="text-base font-normal text-dim">per pull request</span>
                  </p>
                  <p className="text-sm tabular-nums">{now.pct === null ? "–" : `${now.pct}%`} of the time</p>
                </>
              )}
              {prev && (
                <p className="text-sm tabular-nums text-dim">
                  before:{" "}
                  {k === "checks" && !beforeChecksKnown
                    ? "not known"
                    : `${formatDays(prev.perPull)}, ${prev.pct === null ? "–" : `${prev.pct}%`}`}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-4 grid gap-1 text-sm text-dim">
        <p>
          {countText(totals.closed)} closed.
          {few(totals.closed) && <> {few(totals.closed)}.</>}
        </p>
        <p>
          Check results known for {totals.checksKnown} of {totals.closed}.
        </p>
        <p>
          Changes requested on {totals.pullsWithChanges} of {totals.closed} closed pull requests.
        </p>
      </div>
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
  const head = ["Reviews given", "Median response time", "Comments on others’ work", "Never answered"];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left">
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
          {figures.map((r) => {
            const p = before?.find((x) => x.memberId === r.memberId) ?? null;
            const name = names.get(r.memberId) ?? r.githubLogin;
            return (
              <tr key={r.memberId} className="align-top">
                <td className="whitespace-nowrap py-3 pr-4">
                  <div className="flex items-center gap-3">
                    <Initials name={name} />
                    <Link href={`/people/${r.memberId}`} className="font-medium hover:underline">
                      {name}
                    </Link>
                  </div>
                </td>
                <td className="py-3 pr-4">
                  <Cell value={String(r.reviewsGiven)} before={p ? String(p.reviewsGiven) : null} />
                </td>
                <td className="py-3 pr-4">
                  <Cell
                    value={formatHours(r.response.median)}
                    sub={
                      r.response.n === 0
                        ? "No requests answered"
                        : `${r.response.n} answered${r.response.n < FEW ? ", too few" : ""}`
                    }
                    before={p ? (p.response.n === 0 ? "no data" : `${formatHours(p.response.median)}`) : null}
                  />
                </td>
                <td className="py-3 pr-4">
                  <Cell value={String(r.commentsGiven)} before={p ? String(p.commentsGiven) : null} />
                </td>
                <td className="py-3 pr-4">
                  <Cell value={String(r.unanswered)} before={p ? String(p.unanswered) : null} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const Cell = ({ value, sub, before }: { value: string; sub?: string; before: string | null }) => (
  <>
    <span className="text-lg font-medium tabular-nums">{value}</span>
    {sub && <span className="block text-sm text-dim">{sub}</span>}
    {before !== null && <span className="block text-sm text-dim">before {before}</span>}
  </>
);

function SizesChart({ page }: { page: ReviewPage }) {
  const max = Math.max(0, ...page.sizes.map((z) => z.median ?? 0));
  if (page.sizes.every((z) => z.n === 0)) {
    return <p className="text-dim">No pull requests merged in this period.</p>;
  }
  return (
    <ul className="grid gap-3">
      {page.sizes.map((z) => {
        const text =
          z.n === 0
            ? `${z.label}: no pull requests merged`
            : `${z.label}: median ${formatHours(z.median)} to merge, ${countText(z.n)}`;
        return (
          <li key={z.label} className="grid gap-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-sm font-medium">{z.label}</span>
              <span className="text-sm tabular-nums">
                {z.n === 0 ? "none merged" : `${formatHours(z.median)}, ${z.n} merged`}
                {z.n > 0 && z.n < FEW && <span className="text-dim">, too few to judge</span>}
              </span>
            </div>
            <Bar
              className="h-3"
              max={max}
              label={text}
              segments={[{ value: z.median ?? 0, color: "bg-brand", title: text }]}
            />
          </li>
        );
      })}
    </ul>
  );
}

function Slowest({ page }: { page: ReviewPage }) {
  if (!page.slowest.length) return <p className="text-dim">No pull requests closed in this period.</p>;
  return (
    <ol className="divide-y divide-line">
      {page.slowest.map((x) => (
        <li key={x.pull.id} className="grid gap-1 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-4">
          <div className="min-w-0">
            <a href={x.pull.url} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
              <bdi>{x.pull.title}</bdi>
            </a>
            <p className="text-sm text-dim">
              {x.issue?.url ? (
                <a
                  href={x.issue.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-ink underline underline-offset-2"
                >
                  {x.issue.key}
                </a>
              ) : (
                (x.issue?.key ?? x.pull.issueKey)
              )}
              {(x.issue || x.pull.issueKey) && " · "}
              {x.authorName}
            </p>
          </div>
          <p className="text-sm tabular-nums md:text-right">
            <strong className="font-medium">{formatHours(x.hours)}</strong> in total
            <span className="block text-dim">
              Mostly waiting for {REASON[x.reason]}: {formatHours(x.reasonHours)}
              {!x.merged && ", closed without merge"}
            </span>
          </p>
        </li>
      ))}
    </ol>
  );
}
