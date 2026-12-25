import type { Metadata } from "next";
import Link from "next/link";
import { finishedIn, lastDays } from "./flow/shared";
import { select } from "./planner/select";
import { IssueLink, TextLink } from "@/components/charts";
import { Empty, PageHead, Panel, PRESENCE_META } from "@/components/ui";
import { addDays, dayRange, formatDay, formatDays, toDay, today, weekday } from "@/lib/dates";
import { loadSnapshot } from "@/lib/db";
import { dist, issueFlows, sizeTable } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { WORKING_STATUSES, type PresenceStatus } from "@/lib/types";

export const metadata: Metadata = { title: "Overview" };

const ON: Record<PresenceStatus, string> = {
  office: "bg-office text-panel", remote: "bg-remote text-panel", vacation: "bg-vacation text-ink dark:text-ground",
  sick: "bg-sick text-panel", other: "bg-other text-panel",
};

const loadText = (load: number, likely: number, high: number) =>
  load > high ? `${load - high} points more than the high estimate.`
    : load > likely ? `${load - likely} points more than likely capacity.`
    : `Room for about ${likely - load} more points.`;

export default function Overview() {
  const s = loadSnapshot();
  const members = s.members.filter((m) => m.active);
  if (!members.length) {
    return (
      <>
        <PageHead title="No one on the team yet" />
        <Empty title="Add the people you lead"><TextLink href="/team">Go to Team</TextLink> to add them, then mark who is here.</Empty>
      </>
    );
  }
  const now = today();
  const holiday = s.holidays.find((h) => h.day === now);
  const workingDay = !holiday && s.settings.workWeek.includes(weekday(now));
  const marked = new Map(s.presence.filter((p) => p.day === now).map((p) => [p.memberId, p.status]));
  const inCount = members.filter((m) => { const x = marked.get(m.id); return x && WORKING_STATUSES.includes(x); }).length;
  const unmarked = members.filter((m) => !marked.has(m.id)).length;
  const title = !workingDay && !marked.size
    ? (holiday ? `${holiday.name}: holiday today` : "No one is due in today")
    : `${inCount} of ${members.length} in today${unmarked && workingDay ? `, ${unmarked} not marked` : ""}`;

  const names = new Map(members.map((m) => [m.id, m.name]));
  const until = addDays(now, 14);
  const away = members.flatMap((m) => {
    const days = s.presence
      .filter((p) => p.memberId === m.id && p.day >= now && p.day <= until && !WORKING_STATUSES.includes(p.status)
        && s.settings.workWeek.includes(weekday(p.day)) && !s.holidays.some((h) => h.day === p.day))
      .sort((a, b) => a.day.localeCompare(b.day));
    // join days of one status when only non-working days lie between them
    const spans: { from: string; to: string; status: PresenceStatus; n: number }[] = [];
    for (const p of days) {
      const last = spans.at(-1);
      const gap = last && dayRange(addDays(last.to, 1), addDays(p.day, -1)).some((d) => s.settings.workWeek.includes(weekday(d)) && !s.holidays.some((h) => h.day === d));
      if (last && last.status === p.status && !gap) { last.to = p.day; last.n++; }
      else spans.push({ from: p.day, to: p.day, status: p.status, n: 1 });
    }
    return spans.map((x) => ({ ...x, member: m }));
  }).sort((a, b) => a.from.localeCompare(b.from) || a.member.name.localeCompare(b.member.name));

  const hasWork = s.issues.length > 0;
  const flows = hasWork ? issueFlows(s) : [];
  const ours = flows.filter((f) => f.memberId !== null && names.has(f.memberId));
  const cur = lastDays(30), prev = lastDays(30, 30);
  const curDone = finishedIn(ours, cur.start, cur.end), prevDone = finishedIn(ours, prev.start, prev.end);
  const stages = ([["Dev", "devDays"], ["Review", "reviewDays"], ["Cycle", "cycleDays"]] as const).map(([label, k]) => ({
    label, now: dist(curDone.map((f) => f[k])), before: dist(prevDone.map((f) => f[k])),
  }));

  const active = s.sprints.find((x) => x.state === "active" && x.endAt);
  const activePlan = active && hasWork
    ? planSprint(s, { start: now, end: [toDay(new Date(active.endAt!)), now].sort()[1]!, sprintId: active.id })
    : null;
  const next = select(s);
  const advice = hasWork ? planSprint(s, next).advice.slice(0, 3) : [];
  // same rule as the planner's advice: the p85 for that size, or for all work when the size has too little history
  const history = lastDays(s.settings.historyDays).start;
  const sizes = hasWork ? sizeTable(s, history, now) : [];
  const anySize = dist(finishedIn(flows, history, now).map((f) => f.cycleDays));
  const long = ours.filter((f) => f.ageDays !== null)
    .map((f) => {
      const row = sizes.find((r) => r.points === f.issue.points);
      return { f, usual: row && row.cycle.n >= 3 ? row.cycle.p85 : anySize.n >= 5 ? anySize.p85 : null };
    })
    .filter((x) => x.usual !== null && x.f.ageDays! > x.usual)
    .sort((a, b) => b.f.ageDays! - a.f.ageDays!);

  return (
    <>
      <PageHead title={title} sub={`${formatDay(now, { weekday: "long", day: "numeric", month: "long" })}${!workingDay ? `. ${holiday ? "Public holiday" : "Not a working day"}.` : ""}`}
        actions={<TextLink href="/presence">Mark presence</TextLink>} />
      <ul aria-label="Roll call" className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {members.map((m) => {
          const st = marked.get(m.id);
          return (
            <li key={m.id} className="min-w-0">
              <Link href={`/people/${m.id}`} className={`flex h-32 flex-col justify-between rounded-lg p-3 sm:h-40 sm:p-4 ${st ? ON[st] : "border-2 border-dashed border-dim"}`}>
                <span className="text-xl font-medium leading-tight [overflow-wrap:anywhere] sm:text-2xl">{m.name}</span>
                <span className="font-medium">{st ? PRESENCE_META[st].label : "Not marked"}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      {!hasWork && (
        <div className="mb-4">
          <Empty title="No Jira data synced yet">Presence works without it. <TextLink href="/settings">Connect Jira in Settings</TextLink> to see flow and sprint capacity.</Empty>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        {hasWork && (
          <Panel title={active ? `${active.name}, what is left` : "Current sprint"} note={active?.endAt ? `Ends ${formatDay(toDay(new Date(active.endAt)))}` : undefined}>
            {activePlan ? (
              <>
                <dl className="flex flex-wrap gap-x-10 gap-y-3">
                  {([["Likely capacity", activePlan.likely, "points"], ["Open in sprint", activePlan.assigned + activePlan.unassigned, "points"],
                    ["Time left", dayRange(activePlan.start, activePlan.end).filter((d) => s.settings.workWeek.includes(weekday(d)) && !s.holidays.some((h) => h.day === d)).length, "working days"]] as const).map(([k, v, unit]) => (
                    <div key={k}><dt className="text-sm text-dim">{k}</dt><dd className="text-4xl font-medium tabular-nums">{v}<span className="ml-2 text-base font-normal text-dim">{unit}</span></dd></div>
                  ))}
                </dl>
                <p className="mt-3">{loadText(activePlan.assigned + activePlan.unassigned, activePlan.likely, activePlan.high)} Range {activePlan.low} to {activePlan.high}.
                  {activePlan.unassigned > 0 && ` ${activePlan.unassigned} of the open points have no one assigned.`}</p>
              </>
            ) : <p className="text-dim">No active sprint. <TextLink href="/planner">Plan the next one</TextLink>.</p>}
          </Panel>
        )}

        {hasWork && (
          <Panel title="How long work takes" note="Median working days, last 30 days against the 30 before" actions={<TextLink href="/flow">See flow</TextLink>}>
            <ul className="divide-y divide-line">
              {stages.map((x) => {
                const a = x.now.median, b = x.before.median;
                const diff = a === null || b === null ? null : a - b;
                return (
                  <li key={x.label} className="flex items-baseline gap-4 py-2">
                    <span className="w-16 shrink-0 font-medium">{x.label}</span>
                    <span className="w-20 shrink-0 text-2xl font-medium tabular-nums">{formatDays(a)}</span>
                    <span className="min-w-0 text-sm">
                      {diff === null ? "Nothing to compare with" : Math.abs(diff) < 0.05 ? "About the same as before" : `${formatDays(Math.abs(diff))} ${diff > 0 ? "longer" : "shorter"} than before`}
                      <span className="block text-dim">{x.now.n} finished, before that {formatDays(b)} from {x.before.n}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}

        <Panel title="Away in the next 14 days" actions={<TextLink href="/presence">Calendar</TextLink>}>
          {away.length ? (
            <ul className="divide-y divide-line">
              {away.map((a) => (
                <li key={`${a.member.id}-${a.from}`} className="flex flex-wrap items-center gap-x-3 py-2">
                  <span aria-hidden className={`size-3 rounded-sm ${PRESENCE_META[a.status].bg}`} />
                  <Link href={`/people/${a.member.id}`} className="font-medium hover:underline">{a.member.name}</Link>
                  <span className="text-dim">{PRESENCE_META[a.status].label}</span>
                  <span className="ml-auto tabular-nums">{a.from === a.to ? formatDay(a.from) : `${formatDay(a.from)} to ${formatDay(a.to)}`} ({a.n} {a.n === 1 ? "day" : "days"})</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-dim">No leave is marked between now and {formatDay(until)}.</p>}
        </Panel>

        {hasWork && (
          <Panel title="In progress unusually long" note="Past the time 85% of similar finished work took">
            {long.length ? (
              <ul className="divide-y divide-line">
                {long.map(({ f, usual }) => (
                  <li key={f.issue.key} className="flex items-baseline gap-3 py-2">
                    <IssueLink flow={f} />
                    <span className="min-w-0 flex-1">{f.issue.summary}<span className="block text-sm text-dim">{names.get(f.memberId!)}, usual upper limit {formatDays(usual)}</span></span>
                    <span className="whitespace-nowrap text-xl font-medium tabular-nums">{formatDays(f.ageDays)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-dim">Nothing in progress has run past the usual range.</p>}
          </Panel>
        )}

        {hasWork && (
          <Panel title={`Planning advice: ${next.name}`} note={`${formatDay(next.start)} to ${formatDay(next.end)}`} actions={<TextLink href="/planner">Open planner</TextLink>} className="xl:col-span-2">
            {advice.length ? (
              <ul className="grid gap-3">
                {advice.map((a) => (
                  <li key={a.title} className={`border-l-4 pl-3 ${a.tone === "warn" ? "border-accent" : a.tone === "good" ? "border-ink" : "border-line"}`}>
                    <p className="font-medium">{a.title}</p><p className="text-dim">{a.detail}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="text-dim">Nothing to flag.</p>}
          </Panel>
        )}
      </div>
    </>
  );
}
