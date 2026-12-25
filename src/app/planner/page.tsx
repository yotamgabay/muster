import type { Metadata } from "next";
import Link from "next/link";
import { RangeBar, RangeLegend, TextLink } from "@/components/charts";
import { Empty, PageHead, Panel } from "@/components/ui";
import { dayRange, formatDay, formatDays, weekday } from "@/lib/dates";
import { loadSnapshot } from "@/lib/db";
import { sizeTable } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { lastDays, nText, type Search } from "../flow/shared";
import { RangeForm } from "./range-form";
import { MAX_DAYS, openSprints, select } from "./select";

export const metadata: Metadata = { title: "Sprint planner" };

export default async function PlannerPage({ searchParams }: { searchParams: Promise<Search> }) {
  const q = await searchParams;
  const s = loadSnapshot();
  const sel = select(s, q);
  const names = new Map(s.members.filter((m) => m.active).map((m) => [m.id, m.name]));
  if (!names.size) {
    return (
      <>
        <PageHead title="Sprint planner" />
        <Empty title="No one on the team yet"><TextLink href="/team">Add your people</TextLink> to plan a sprint.</Empty>
      </>
    );
  }
  const plan = planSprint(s, sel);
  const workingDays = dayRange(sel.start, sel.end).filter((d) => s.settings.workWeek.includes(weekday(d)) && !s.holidays.some((h) => h.day === d)).length;
  const max = Math.max(1, ...plan.members.map((m) => Math.max(m.high, m.assigned)));
  const rows = [...plan.members].sort((a, b) => (names.get(a.memberId) ?? "").localeCompare(names.get(b.memberId) ?? ""));
  const history = lastDays(s.settings.historyDays);
  const sizes = sizeTable(s, history.start, history.end);
  const hasHistory = plan.members.some((m) => m.basis !== "none");
  const load = plan.assigned + plan.unassigned;
  const verdict = !hasHistory ? "Not enough history to suggest a number"
    : sel.sprintId === null ? `The team is likely to finish about ${plan.likely} points`
    : load > plan.high ? `${load - plan.high} points over the high estimate`
    : load > plan.likely ? `${load - plan.likely} points over likely capacity`
    : `Room for about ${plan.likely - load} more points`;

  return (
    <>
      <PageHead title="Sprint planner" sub={`${sel.name}: ${formatDay(sel.start)} to ${formatDay(sel.end)}, ${workingDays} working days.${sel.capped ? ` Shortened to ${MAX_DAYS} days.` : ""}${sel.estimated ? " Jira has no dates for this sprint, so these are a guess." : ""}`} />
      <div className="grid gap-4">
        <Panel>
          <RangeForm selected={sel.sprintId} start={sel.start} end={sel.end}
            sprints={openSprints(s).map((x) => ({ id: x.sprintId!, label: `${x.name} (${x.active ? "active, " : ""}from ${x.estimated ? "about " : ""}${formatDay(x.start)})` }))} />
        </Panel>
        {!s.issues.length && <Empty title="No Jira data synced yet">Available days come from presence. <TextLink href="/settings">Connect Jira in Settings</TextLink> to get point estimates.</Empty>}

        <Panel title={verdict} note={sel.sprintId === null ? "No sprint selected, so nothing counts as assigned." : "Compared with all points in this sprint that are not done, assigned or not."}>
          <dl className="mb-4 flex flex-wrap items-baseline gap-x-10 gap-y-3">
            {([["Likely", plan.likely, "text-6xl"], ["Low", plan.low, "text-3xl"], ["High", plan.high, "text-3xl"], ["Assigned", plan.assigned, "text-3xl"], ["Open in sprint", load, "text-3xl text-accent"]] as const).map(([k, v, size]) => (
              <div key={k}><dt className="text-sm text-dim">{k}</dt><dd className={`font-medium tabular-nums ${size}`}>{v}</dd></div>
            ))}
          </dl>
          <RangeBar low={plan.low} likely={plan.likely} high={plan.high} assigned={load} max={Math.max(plan.high, load)} word="open in the sprint" />
          {plan.unassigned > 0 && <p className="mt-2 text-sm">{plan.unassigned} points in this sprint have no one assigned yet.</p>}
        </Panel>

        <Panel title="By person" note="Points, listed by name. All bars share one scale.">
          <RangeLegend />
          <ul className="divide-y divide-line">
            {rows.map((m) => (
              <li key={m.memberId} className="grid gap-x-4 gap-y-1 py-3 md:grid-cols-[11rem_minmax(0,1fr)_16rem] md:items-center">
                <div>
                  <Link href={`/people/${m.memberId}`} className="font-medium hover:underline">{names.get(m.memberId)}</Link>
                  <p className="text-sm text-dim">{m.availableDays} of {m.workingDays} days</p>
                </div>
                <RangeBar low={m.low} likely={m.likely} high={m.high} assigned={m.assigned} max={max} />
                <p className="text-sm tabular-nums">
                  {m.basis === "none" ? `No estimate. ${m.assigned} assigned.` : `Likely ${m.likely} (${m.low} to ${m.high}), ${m.assigned} assigned`}
                  {m.basis !== "own" && <span className="block text-dim">{m.basis === "team" ? "Based on the team average: too little history of their own." : "No history yet."}</span>}
                </p>
              </li>
            ))}
          </ul>
        </Panel>

        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="Advice">
            {plan.advice.length ? (
              <ul className="grid gap-4">
                {plan.advice.map((a) => (
                  <li key={`${a.title}${a.detail}`} className={`border-l-4 pl-3 ${a.tone === "warn" ? "border-accent" : a.tone === "good" ? "border-ink" : "border-line"}`}>
                    <p className="font-medium">{a.title}</p><p className="text-dim">{a.detail}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="text-dim">Nothing to flag.</p>}
          </Panel>
          <Panel title="How big should a task be?" note={`Team cycle time by size over the last ${s.settings.historyDays} days, against this sprint’s ${workingDays} working days`}>
            {sizes.length ? (
              <ul className="divide-y divide-line">
                {sizes.map((r) => {
                  const { median, p85, n } = r.cycle;
                  const fit = median === null || p85 === null ? "No data" : p85 <= workingDays ? "Fits" : median <= workingDays ? "Risky, consider splitting" : "Too big, split it";
                  return (
                    <li key={r.points} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-3 py-2">
                      <span className="text-2xl font-medium tabular-nums">{r.points}<span className="ml-1 text-sm font-normal text-dim">pt</span></span>
                      <span><span className="font-medium">{n < 5 ? `${fit}, on little evidence` : fit}</span>
                        <span className="block text-sm text-dim">Median {formatDays(median)}, 85% within {formatDays(p85)}, {nText(n)}</span></span>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="text-dim">No estimated issues have finished yet.</p>}
          </Panel>
        </div>
      </div>
    </>
  );
}
