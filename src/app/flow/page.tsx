import type { Metadata } from "next";
import Link from "next/link";
import { Bar, FinishedTable, Legend, RangeSwitch, SizeChart, TextLink, WeeklyTrend } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { reviewFrom, SourceMark } from "@/components/source";
import { TeamTabs } from "@/components/team-tabs";
import { Chip, Empty, Info, Initials, Note, PageHead, Panel } from "@/components/ui";
import { formatDay, formatDays } from "@/lib/dates";
import { loadSnapshot } from "@/lib/db";
import { issueFlows, memberStats, sizeTable, sizing, weeklyTrend } from "@/lib/metrics";
import { finishedIn, lastDays, nText, parseDays, partialNote, type Search } from "./shared";

export const metadata: Metadata = { title: "Delivery times" };

export default async function FlowPage({ searchParams }: { searchParams: Promise<Search> }) {
  const days = parseDays((await searchParams).days);
  const s = loadSnapshot();
  const { start, end } = lastDays(days);
  const partial = partialNote(days, s.settings);
  const members = s.members.filter((m) => m.active).sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(s.members.map((m) => [m.id, m.name]));
  const reviewsLink = <TextLink href="/reviews">Reviews →</TextLink>;

  if (!members.length || !s.issues.length) {
    return (
      <>
        <PageHead title="Team" />
        <TeamTabs current="delivery" />
        {!members.length ? (
          <Empty title="No one on the team yet">
            <TextLink href="/team/manage">Add your people</TextLink> first.
          </Empty>
        ) : (
          <>
            <Empty title="No Jira data synced yet">
              <TextLink href="/settings">Connect Jira in Settings</TextLink> and sync to see how long work takes.
            </Empty>
            <p className="mt-4">{reviewsLink}</p>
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
  const { unit } = sizing(s);
  const review = reviewFrom(
    finished.filter((f) => members.some((m) => m.id === f.memberId)),
    "devDays",
    "reviewDays",
  );

  return (
    <>
      <PageHead
        title="Team"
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
                <FinishedTable flows={finished.slice(0, 20)} names={names} unit={unit} />
              ) : (
                <p className="text-dim">Nothing finished in this range.</p>
              )}
            </DialogButton>
            <DialogButton label="How this is measured" title="How this is measured" variant="drawer">
              <p className="mb-3 max-w-[70ch]">How long work took. All durations are working days.</p>
              <ul className="max-w-[70ch] list-disc space-y-1 pl-5">
                <li>Working days exclude weekends, holidays and the person’s days off.</li>
                <li>
                  Dev runs from the In progress status to the pull request being ready for review, draft time included. Review runs from the pull
                  request being opened (for a draft, from when it is first marked ready) to merge. For a ticket with no
                  linked pull request, Jira times both: Dev ends at the first move into a review status, and Review runs
                  from there to Done.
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
      <TeamTabs current="delivery" />
      {partial && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <Note label="Partial data">{partial}</Note>
          <TextLink href="/settings">Settings</TextLink>
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel
          title={
            <>
              Dev and review time by person
              <SourceMark from={review} />
            </>
          }
          actions={<Info>Median dev plus median review. Listed by name.</Info>}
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
                  <div className="grid gap-1 tabular-nums">
                    <dl className="flex flex-wrap gap-x-5 gap-y-1">
                      <div>
                        <dt className="sr-only">Dev</dt>
                        <dd className="flex items-center gap-1.5 text-lg font-medium">
                          <span aria-hidden className="size-2.5 rounded-sm bg-brand" />
                          {formatDays(st.dev.median)}
                        </dd>
                      </div>
                      <div>
                        <dt className="sr-only">Review</dt>
                        <dd className="flex items-center gap-1.5 text-lg font-medium">
                          <span aria-hidden className="size-2.5 rounded-sm bg-review" />
                          {formatDays(st.review.median)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-dim">Total</dt>
                        <dd className="text-lg font-medium">{formatDays(st.cycle.median)}</dd>
                      </div>
                    </dl>
                    <p className="flex flex-wrap items-center gap-2 text-sm text-dim">
                      85% ≤ {formatDays(st.cycle.p85)} · {st.cycle.n === 0 ? nText(0) : `${st.cycle.n} finished`}
                      {st.cycle.n > 0 && st.cycle.n < 5 && (
                        <Chip title={`Only ${st.cycle.n}, too few to judge`}>Too few</Chip>
                      )}
                    </p>
                  </div>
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
          className={unit === "tickets" ? "xl:col-span-2" : ""}
        >
          <WeeklyTrend points={weeklyTrend(s, start, end)} unit={unit} />
        </Panel>
        {unit !== "tickets" && (
          <Panel
            title={
              <>
                What each estimate really takes
                <SourceMark from="jira" />
              </>
            }
            note={`Cycle time by ${unit === "points" ? "story points" : "estimate"}, in working days`}
          >
            {sizes.length ? (
              <SizeChart rows={sizes} unit={unit} />
            ) : (
              <p className="text-dim">No estimated tickets finished in this range.</p>
            )}
          </Panel>
        )}
      </div>
      <p className="mt-4">{reviewsLink}</p>
    </>
  );
}
