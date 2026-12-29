import type { Metadata } from "next";
import Link from "next/link";
import { Bar, FinishedTable, Legend, RangeSwitch, TextLink, WeeklyTrend } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { EpicsPanel } from "@/components/epics";
import { reviewFrom, SourceMark } from "@/components/source";
import { TeamTabs } from "@/components/team-tabs";
import { Trends } from "@/components/trends";
import { Chip, Empty, Info, Initials, Note, PageHead, Panel } from "@/components/ui";
import { plural, reviewStat } from "@/lib/brief";
import { formatDay, formatDays } from "@/lib/dates";
import { listDirectory, listEpics, listEpicTickets, loadSnapshot } from "@/lib/db";
import { epicProgress } from "@/lib/epics";
import { memberName } from "@/lib/member-name";
import { issueFlows, memberStats, sizing, weeklyTrend } from "@/lib/metrics";
import { trend } from "@/lib/trends";
import { finishedIn, lastDays, parseDays, partialNote, type Search, syncNote } from "./shared";

export const metadata: Metadata = { title: "Delivery times" };

export default async function FlowPage({ searchParams }: { searchParams: Promise<Search> }) {
  const days = parseDays((await searchParams).days);
  const s = loadSnapshot();
  const { start, end } = lastDays(days);
  const partial = partialNote(days, s.settings);
  const members = s.members.filter((m) => m.active).sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(s.members.map((m) => [m.id, memberName(m, s.members)]));
  const jiraNames = new Map(
    listDirectory()
      .filter((u) => u.source === "jira")
      .map((u): [string, string] => [u.id, u.name]),
  );
  const reviewsLink = <TextLink href="/reviews">Reviews →</TextLink>;

  if (!members.length || !s.issues.length) {
    return (
      <>
        <PageHead title="Team" />
        <TeamTabs current="delivery" />
        {!members.length ? (
          <Empty title="No one on the team yet">
            <TextLink href="/team/manage">Add your people</TextLink>
          </Empty>
        ) : (
          <>
            <Empty title="No Jira data synced yet">
              <TextLink href="/settings">Connect Jira in Settings</TextLink>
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
  const { unit } = sizing(s);
  const clock = new Date();
  const flows = issueFlows(s, clock);
  const recent = reviewStat(s, flows, clock);
  const sync = syncNote(s.settings);
  const review = reviewFrom(
    finished.filter((f) => members.some((m) => m.id === f.memberId)),
    "devDays",
    "reviewDays",
  );
  const epics = epicProgress(listEpics(), listEpicTickets(), new Date());
  const epicBlock = epics.length ? (
    <EpicsPanel rows={epics} />
  ) : s.settings.epicsSynced ? (
    <Empty title="No open or recently updated epics" />
  ) : (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Chip>Sync Jira to see epics</Chip>
      <TextLink href="/settings">Settings</TextLink>
    </div>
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
                <FinishedTable flows={finished.slice(0, 20)} names={names} jiraNames={jiraNames} unit={unit} />
              ) : (
                <p className="text-dim">Nothing finished in this range.</p>
              )}
            </DialogButton>
            <DialogButton label="How this is measured" title="How this is measured" variant="drawer">
              <p className="mb-3 max-w-[70ch]">How long work took. All durations are working days.</p>
              <ul className="max-w-[70ch] list-disc space-y-1 ps-5">
                <li>Working days exclude weekends, holidays and the person’s days off.</li>
                <li>
                  Dev runs from In progress until the pull request is ready for review; Review runs from there to merge.
                  With no linked pull request, Dev ends at the first move into a review status, and Review at Done.
                </li>
                <li>
                  Medians add up differently from totals, so median dev plus median review need not equal median cycle.
                </li>
                <li>"85% ≤" means 85% of timed tickets took that long or less. The median is the middle one.</li>
                <li>These numbers describe the work, not a person’s worth.</li>
              </ul>
            </DialogButton>
          </>
        }
      />
      <TeamTabs current="delivery" />
      <section aria-label="How the team is doing" className="mb-4">
        <Trends
          unit={unit}
          name="Team"
          points={trend(s, flows, clock)}
          counts={recent ? { review: `Median of ${plural(recent.n, "ticket")} in the last 4 weeks` } : undefined}
        />
        {sync && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <Note label="Sync needed">{sync}</Note>
            <TextLink href="/settings">Settings</TextLink>
          </div>
        )}
      </section>
      {partial && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <Note label="Partial data">{partial}</Note>
          <TextLink href="/settings">Settings</TextLink>
        </div>
      )}
      <div className="grid gap-4">
        <div id="epics" className="grid min-w-0 gap-4">
          {epicBlock}
        </div>
        <Panel
          title={
            <>
              Dev and review time by person
              <SourceMark from={review} />
            </>
          }
          actions={<Info>Median dev plus median review. Listed by name.</Info>}
        >
          <Legend
            items={[
              ["size-3 rounded-sm bg-brand", "Dev"],
              ["size-3 rounded-sm bg-review", "Review"],
            ]}
          />
          <ul className="divide-y divide-line">
            {rows.map(({ m, st }) => {
              const label = names.get(m.id) ?? m.name;
              const text = `${label}: median dev ${formatDays(st.dev.median)}, median review ${formatDays(st.review.median)}`;
              return (
                <li
                  key={m.id}
                  className="grid gap-x-4 gap-y-1 py-3 md:grid-cols-[10rem_minmax(0,1fr)_21rem] md:items-center"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Initials name={label} />
                    <Link href={`/people/${m.id}?days=${days}`} className="min-w-0 font-medium hover:underline">
                      {label}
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
                        title: `${label} dev: ${formatDays(st.dev.median)} (${st.dev.n} timed)`,
                      },
                      {
                        value: st.review.median ?? 0,
                        color: "bg-review",
                        title: `${label} review: ${formatDays(st.review.median)} (${st.review.n} timed)`,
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
                    {st.cycle.n > 0 && (
                      <p className="flex flex-wrap items-center gap-2 text-sm text-dim">
                        85% ≤ {formatDays(st.cycle.p85)} · {st.cycle.n} timed
                        {st.cycle.n < 5 && <Chip title={`Only ${st.cycle.n}, too few to judge`}>Too few</Chip>}
                      </p>
                    )}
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
        >
          <WeeklyTrend points={weeklyTrend(s, start, end)} unit={unit} />
        </Panel>
      </div>
      <p className="mt-4">{reviewsLink}</p>
    </>
  );
}
