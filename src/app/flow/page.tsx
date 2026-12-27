import type { Metadata } from "next";
import Link from "next/link";
import { Bar, FinishedTable, Legend, RangeSwitch, SizeChart, TextLink, WeeklyTrend } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { ReviewByPerson, ReviewPanel } from "@/components/reviews";
import { reviewFrom, SourceMark } from "@/components/source";
import { Empty, Initials, PageHead, Panel } from "@/components/ui";
import { formatDay, formatDays } from "@/lib/dates";
import { listPullActivity, loadSnapshot } from "@/lib/db";
import { issueFlows, memberStats, sizeTable, weeklyTrend } from "@/lib/metrics";
import { reviewFigures, reviewPeriods, teamFigures } from "@/lib/reviews";
import { finishedIn, lastDays, nText, parseDays, partialNote, type Search } from "./shared";

export const metadata: Metadata = { title: "Delivery times" };

export default async function FlowPage({ searchParams }: { searchParams: Promise<Search> }) {
  const days = parseDays((await searchParams).days);
  const s = loadSnapshot();
  const { start, end } = lastDays(days);
  const partial = partialNote(days, s.settings);
  const members = s.members.filter((m) => m.active).sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(s.members.map((m) => [m.id, m.name]));

  // Team review figures from GitHub: the period against the earlier one. Activity is read once.
  const activity = listPullActivity();
  const periods = reviewPeriods(s, new Date());
  const now = activity.length ? reviewFigures(s, activity, periods.start, periods.end) : [];
  const prev =
    activity.length && periods.comparable ? reviewFigures(s, activity, periods.before.start, periods.before.end) : null;
  const reviewSection = !activity.length ? (
    <Empty title="No review data from GitHub yet">
      <TextLink href="/settings">Sync GitHub in Settings</TextLink>
    </Empty>
  ) : !now.length ? (
    <Empty title="No GitHub accounts linked">
      <TextLink href="/team/manage">Link their GitHub logins</TextLink> to see team reviews.
    </Empty>
  ) : (
    <ReviewPanel
      title="Team reviews"
      team
      now={teamFigures(now)}
      before={prev ? teamFigures(prev) : null}
      period={periods}
      actions={
        <DialogButton label="By person" title="Reviews by person" mark={<SourceMark from="github" />} variant="wide">
          <ReviewByPerson
            partial={periods.partial}
            resync={periods.resync}
            people={now.map((r) => ({
              id: r.memberId,
              name: names.get(r.memberId) ?? r.githubLogin,
              now: r,
              before: prev?.find((x) => x.memberId === r.memberId) ?? null,
            }))}
          />
        </DialogButton>
      }
    />
  );

  if (!members.length || !s.issues.length) {
    return (
      <>
        <PageHead title="Delivery times" />
        {!members.length ? (
          <Empty title="No one on the team yet">
            <TextLink href="/team/manage">Add your people</TextLink> first.
          </Empty>
        ) : (
          <>
            <Empty title="No Jira data synced yet">
              <TextLink href="/settings">Connect Jira in Settings</TextLink> and sync to see how long work takes.
            </Empty>
            <div className="mt-4">{reviewSection}</div>
          </>
        )}
      </>
    );
  }
  const stats = new Map(memberStats(s, start, end).map((x) => [x.memberId, x]));
  const rows = members.flatMap((m) => {
    const st = stats.get(m.id);
    return st ? [{ m, st }] : [];
  });
  const max = Math.max(0, ...rows.map((r) => (r.st.dev.median ?? 0) + (r.st.review.median ?? 0)));
  const finished = finishedIn(issueFlows(s), start, end);
  const sizes = sizeTable(s, start, end);
  const review = reviewFrom(
    finished.filter((f) => members.some((m) => m.id === f.memberId)),
    "devDays",
    "reviewDays",
  );

  return (
    <>
      <PageHead
        title="Delivery times"
        mark={<SourceMark from={review} />}
        sub={`${formatDay(start)} to ${formatDay(end)}, in working days`}
        actions={
          <>
            <RangeSwitch base="/flow" days={days} />
            <DialogButton
              label="Recently finished"
              title="Recently finished"
              mark={<SourceMark from="jira" />}
              variant="wide"
            >
              <p className="mb-3 text-sm text-dim">
                {finished.length > 20 ? `Latest 20 of ${finished.length}` : `${finished.length} in this range`}
              </p>
              {partial && <p className="mb-3 text-sm text-dim">{partial}</p>}
              {finished.length ? (
                <FinishedTable flows={finished.slice(0, 20)} names={names} />
              ) : (
                <p className="text-dim">Nothing finished in this range.</p>
              )}
            </DialogButton>
            <DialogButton label="How this is measured" title="How this is measured" variant="drawer">
              <p className="mb-3 max-w-[70ch]">How long work took. All durations are working days.</p>
              <ul className="max-w-[70ch] list-disc space-y-1 pl-5">
                <li>Working days exclude weekends, holidays and the person’s days off.</li>
                <li>
                  Dev runs from the In progress status to the pull request being opened. Review runs from the pull
                  request being opened to merge. For a ticket with no linked pull request, Jira times both: Dev ends at
                  the first move into a review status, and Review runs from there to Done.
                </li>
                <li>
                  Medians add up differently from totals, so median dev plus median review need not equal median cycle.
                </li>
                <li>
                  "85% within" means 85% of finished tickets took that long or less. The median is the middle one.
                </li>
                <li>These numbers describe the work, not a person’s worth.</li>
              </ul>
            </DialogButton>
          </>
        }
      />
      {partial && <p className="mb-3 text-sm text-dim">{partial}</p>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel
          tip="flow"
          title={
            <>
              Dev and review time by person
              <SourceMark from={review} />
            </>
          }
          note="Median dev plus median review. Listed by name."
          className="xl:col-span-2"
        >
          <Legend
            items={[
              ["size-3 rounded-sm bg-brand", "Dev"],
              ["size-3 rounded-sm bg-review", "Review"],
            ]}
          />
          <ul className="divide-y divide-line">
            {rows.map(({ m, st }) => {
              const text = `${m.name}: median dev ${formatDays(st.dev.median)}, median review ${formatDays(st.review.median)}`;
              return (
                <li
                  key={m.id}
                  className="grid gap-x-4 gap-y-1 py-3 md:grid-cols-[10rem_minmax(0,1fr)_21rem] md:items-center"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Initials name={m.name} />
                    <Link href={`/people/${m.id}?days=${days}`} className="min-w-0 font-medium hover:underline">
                      {m.name}
                    </Link>
                  </div>
                  <Bar
                    className="h-6"
                    max={max}
                    label={text}
                    segments={[
                      {
                        value: st.dev.median ?? 0,
                        color: "bg-brand",
                        title: `${m.name} dev: ${formatDays(st.dev.median)} (${st.dev.n} finished)`,
                      },
                      {
                        value: st.review.median ?? 0,
                        color: "bg-review",
                        title: `${m.name} review: ${formatDays(st.review.median)} (${st.review.n} finished)`,
                      },
                    ]}
                  />
                  <p className="text-sm tabular-nums">
                    Dev {formatDays(st.dev.median)}, review {formatDays(st.review.median)}
                    <span className="block text-dim">
                      In total {formatDays(st.cycle.median)}, 85% within {formatDays(st.cycle.p85)}, {nText(st.cycle.n)}
                    </span>
                  </p>
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel
          title={
            <>
              Week by week
              <SourceMark from="jira" />
            </>
          }
        >
          <WeeklyTrend points={weeklyTrend(s, start, end)} />
        </Panel>
        <Panel
          title={
            <>
              What each estimate really takes
              <SourceMark from="jira" />
            </>
          }
          note="Cycle time by story points, in working days"
        >
          {sizes.length ? (
            <SizeChart rows={sizes} />
          ) : (
            <p className="text-dim">No estimated tickets finished in this range.</p>
          )}
        </Panel>
      </div>
      <div className="mt-4">{reviewSection}</div>
    </>
  );
}
