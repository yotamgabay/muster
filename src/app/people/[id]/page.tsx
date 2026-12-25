import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { finishedIn, lastDays, median, nText, parseDays, type Search } from "../../flow/shared";
import { FinishedTable, IssueLink, RangeSwitch, SizeChart, TextLink, WeeklyTrend } from "@/components/charts";
import { Empty, Initials, PageHead, Panel, PRESENCE_META, PresenceTag } from "@/components/ui";
import { formatDay, formatDays, today } from "@/lib/dates";
import { listDirectory, listMembers, loadSnapshot } from "@/lib/db";
import { dist, issueFlows, memberStats, presenceCounts, sizeTable, weeklyTrend } from "@/lib/metrics";
import { PRESENCE, type Dist } from "@/lib/types";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Search> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return { title: listMembers().find((m) => String(m.id) === id)?.name ?? "Person" };
}

export default async function PersonPage({ params, searchParams }: Props) {
  const { id } = await params;
  const days = parseDays((await searchParams).days);
  const loaded = loadSnapshot();
  const member = loaded.members.find((m) => String(m.id) === id);
  if (!member) notFound();
  // include this person in the statistics even when they are no longer active
  const s = { ...loaded, members: loaded.members.map((m) => (m === member ? { ...m, active: true } : m)) };
  const { start, end } = lastDays(days);
  const all = memberStats(s, start, end);
  const me = all.find((x) => x.memberId === member.id)!;
  const teamIds = new Set(all.map((x) => x.memberId));
  const teamDone = finishedIn(issueFlows(s), start, end).filter((f) => f.memberId !== null && teamIds.has(f.memberId));
  const mine = teamDone.filter((f) => f.memberId === member.id);
  const presence = presenceCounts(s, start, end).find((p) => p.memberId === member.id)!;
  const sizes = sizeTable(s, start, end, member.id);
  const status = s.presence.find((p) => p.memberId === member.id && p.day === today())?.status ?? null;
  const directory = listDirectory();
  const jiraName = directory.find((u) => u.source === "jira" && u.id === member.jiraAccountId)?.name ?? member.jiraAccountId;
  const site = s.settings.jiraSite;

  const durations: { label: string; d: Dist; team: number | null }[] = ([["Dev time", "devDays", me.dev], ["Review time", "reviewDays", me.review], ["Cycle time", "cycleDays", me.cycle]] as const)
    .map(([label, k, d]) => ({ label, d, team: dist(teamDone.map((f) => f[k])).median }));
  const firstReviewTeam = median(all.map((x) => x.firstReview.median));
  durations.push({ label: "First review", d: me.firstReview, team: firstReviewTeam });
  const num = (n: number | null, digits = 0) => (n === null ? "–" : n.toFixed(digits));
  const counts = [
    ["Finished issues", num(me.doneIssues), num(median(all.map((x) => x.doneIssues)), 1), ""],
    ["Finished points", num(me.donePoints), num(median(all.map((x) => x.donePoints)), 1), ""],
    ["Points per available day", num(me.pointsPerDay, 2), num(median(all.map((x) => x.pointsPerDay)), 2), `${me.availableDays} available days`],
    ["Merged pull requests", num(me.mergedPulls), num(median(all.map((x) => x.mergedPulls)), 1), ""],
    ["Median PR size", num(me.medianPullSize), num(median(all.map((x) => x.medianPullSize))), "lines changed"],
  ] as const;
  const total = PRESENCE.reduce((n, p) => n + presence.counts[p], presence.unmarked);
  const segments = [
    ...PRESENCE.map((p) => ({ label: PRESENCE_META[p].label, n: presence.counts[p], color: PRESENCE_META[p].bg })),
    { label: "Not marked", n: presence.unmarked, color: "border border-dim" },
  ].filter((x) => x.n > 0);
  const hasWork = s.issues.length > 0;

  return (
    <>
      <PageHead title={member.name}
        sub={<span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Initials name={member.name} />
          <span>{member.role || "No role set"}{member.active ? "" : " (inactive)"}</span>
          <span className="inline-flex items-center gap-2">Today: <PresenceTag status={status} /></span>
          <span>Jira: {!member.jiraAccountId ? "not linked" : site
            ? <a className="underline underline-offset-2" href={`https://${site}/jira/people/${encodeURIComponent(member.jiraAccountId)}`} target="_blank" rel="noreferrer">{jiraName}</a> : jiraName}</span>
          <span>GitHub: {!member.githubLogin ? "not linked"
            : <a className="underline underline-offset-2" href={`https://github.com/${encodeURIComponent(member.githubLogin)}`} target="_blank" rel="noreferrer">{member.githubLogin}</a>}</span>
        </span>}
        actions={<RangeSwitch base={`/people/${member.id}`} days={days} />} />

      <div className="grid gap-4 xl:grid-cols-2">
        {!hasWork && (
          <div className="xl:col-span-2"><Empty title="No Jira data synced yet"><TextLink href="/settings">Connect Jira in Settings</TextLink> to see how long their work takes.</Empty></div>
        )}
        {hasWork && (
          <Panel title="Time taken" note={`${formatDay(start)} to ${formatDay(end)}, working days`}>
            <ul className="divide-y divide-line">
              {durations.map((x) => (
                <li key={x.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-3">
                  <span className="font-medium">{x.label}</span>
                  <span className="text-3xl font-medium tabular-nums">{formatDays(x.d.median)}</span>
                  <span className="col-span-2 text-sm text-dim">
                    85% within {formatDays(x.d.p85)}, {x.d.n < 5 ? <strong className="font-medium text-ink">{x.d.n === 0 ? "None" : `Only ${x.d.n}`} {x.label === "First review" ? "reviewed" : "finished"}</strong> : nText(x.d.n)}. Team median {formatDays(x.team)}.
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {hasWork && (
          <Panel title="Output" note="Depends on the kind of work taken on">
            <dl className="divide-y divide-line">
              {counts.map(([label, value, team, unit]) => (
                <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-3">
                  <dt className="font-medium">{label}</dt>
                  <dd className="text-3xl font-medium tabular-nums">{value}</dd>
                  <dd className="col-span-2 text-sm text-dim">Team median {team}{unit && `, ${unit}`}{label.startsWith("Finished") || label.startsWith("Points") ? (me.doneIssues === 0 ? ". None finished" : me.doneIssues < 5 ? `. Only ${me.doneIssues} finished` : "") : ""}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}

        <Panel title="Presence" note={`${total} working days, ${formatDay(start)} to ${formatDay(end)}`} actions={<TextLink href="/presence">Calendar</TextLink>} className="xl:col-span-2">
          <div role="img" aria-label={segments.map((x) => `${x.label} ${x.n}`).join(", ")} className="mb-3 flex h-8 gap-0.5 overflow-hidden rounded-sm">
            {segments.map((x) => <span key={x.label} title={`${x.label}: ${x.n} days`} className={x.color} style={{ flexGrow: x.n, flexBasis: 0 }} />)}
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            {segments.map((x) => (
              <li key={x.label} className="flex items-center gap-2"><span aria-hidden className={`size-3 rounded-sm ${x.color}`} />{x.label} <span className="font-medium tabular-nums">{x.n}</span></li>
            ))}
          </ul>
        </Panel>

        {hasWork && (
          <>
            <Panel title="Week by week"><WeeklyTrend points={weeklyTrend(s, start, end, member.id)} /></Panel>
            <Panel title="What each estimate takes them" note="Cycle time by story points, in working days">
              {sizes.length ? <SizeChart rows={sizes} /> : <p className="text-dim">No estimated issues finished in this range.</p>}
            </Panel>
            <Panel title="In progress now" className="xl:col-span-2">
              {me.inProgress.length ? (
                <ul className="divide-y divide-line">
                  {me.inProgress.map((f) => (
                    <li key={f.issue.key} className="flex items-baseline gap-3 py-2">
                      <IssueLink flow={f} />
                      <span className="min-w-0 flex-1">{f.issue.summary}<span className="block text-sm text-dim">{f.issue.status}{f.issue.points !== null && `, ${f.issue.points} ${f.issue.points === 1 ? "point" : "points"}`}</span></span>
                      <span className="whitespace-nowrap font-medium tabular-nums">{formatDays(f.ageDays)} so far</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-dim">Nothing in progress.</p>}
            </Panel>
            <Panel title="Recently finished" note={mine.length > 15 ? `Latest 15 of ${mine.length}` : `${mine.length} in this range`} className="xl:col-span-2">
              {mine.length ? <FinishedTable flows={mine.slice(0, 15)} /> : <p className="text-dim">Nothing finished in this range.</p>}
            </Panel>
          </>
        )}
      </div>
    </>
  );
}
