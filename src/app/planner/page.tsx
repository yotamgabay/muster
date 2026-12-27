import type { Metadata } from "next";
import Link from "next/link";
import { LoadBar, TextLink } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { SourceMark } from "@/components/source";
import { TicketText } from "@/components/ticket-text";
import { Empty, Initials, PageHead, Panel } from "@/components/ui";
import { plural } from "@/lib/brief";
import { dayRange, formatDay, formatDays, weekday } from "@/lib/dates";
import { loadSnapshot } from "@/lib/db";
import { amount, jiraDays, sizeTable, sizing } from "@/lib/metrics";
import { loadFacts, loadWords, planSprint } from "@/lib/planner";
import { ticketLinks } from "@/lib/tickets";
import { lastDays, nText, type Search, syncNote } from "../flow/shared";
import { RangeForm } from "./range-form";
import { MAX_DAYS, openSprints, select } from "./select";

export const metadata: Metadata = { title: "Sprint" };

export default async function PlannerPage({ searchParams }: { searchParams: Promise<Search> }) {
  const q = await searchParams;
  const s = loadSnapshot();
  const sel = select(s, q);
  const links = ticketLinks(s.issues);
  const names = new Map(s.members.filter((m) => m.active).map((m) => [m.id, m.name]));
  if (!names.size) {
    return (
      <>
        <PageHead title="Sprint planner" />
        <Empty title="No one on the team yet">
          <TextLink href="/team/manage">Add your people</TextLink> to plan a sprint.
        </Empty>
      </>
    );
  }
  const plan = planSprint(s, sel);
  const workingDays = dayRange(sel.start, sel.end).filter(
    (d) => s.settings.workWeek.includes(weekday(d)) && !s.holidays.some((h) => h.day === d),
  ).length;
  const max = Math.max(1, ...plan.members.map((m) => Math.max(m.high, m.assigned)));
  const rows = [...plan.members].sort((a, b) =>
    (names.get(a.memberId) ?? "").localeCompare(names.get(b.memberId) ?? ""),
  );
  const history = lastDays(jiraDays(s.settings));
  const sizes = sizeTable(s, history.start, history.end);
  const hasHistory = plan.members.some((m) => m.basis !== "none");
  const load = plan.assigned + plan.unassigned;
  const unit = sizing(s).unit;
  const verdict = !hasHistory
    ? "Not enough history to suggest a number yet"
    : sel.sprintId === null
      ? `Plan for about ${amount(plan.likely, unit)}`
      : loadWords(sel.name, load, plan, unit).verdict;
  const running = openSprints(s).some((x) => x.active && x.sprintId === sel.sprintId);

  return (
    <>
      <PageHead
        title={verdict}
        mark={sel.sprintId !== null && <SourceMark from="jira" />}
        sub={`${running ? "What is left: " : ""}${formatDay(sel.start)} to ${formatDay(sel.end)}, ${plural(workingDays, "working day")}.${sel.capped ? ` Shortened to ${MAX_DAYS} days.` : ""}${sel.estimated ? " Jira has no dates for this sprint, so these are a guess." : ""}`}
        actions={
          <>
            <DialogButton label="Change dates" title="Choose another sprint or dates" mark={<SourceMark from="jira" />}>
              <RangeForm
                selected={sel.sprintId}
                start={sel.start}
                end={sel.end}
                sprints={openSprints(s).map((x) => ({
                  id: x.sprintId,
                  label: `${x.name} (${x.active ? "running now" : `from ${x.estimated ? "about " : ""}${formatDay(x.start)}`})`,
                }))}
              />
            </DialogButton>
            <DialogButton
              label="Point sizes"
              title="How many points should a ticket get?"
              mark={<SourceMark from="jira" />}
              variant="drawer"
            >
              <p className="mb-3 text-sm text-dim">What each size has really taken</p>
              {sizes.length ? (
                <ul className="divide-y divide-line">
                  {sizes.map((r) => {
                    const { median, p85, n } = r.cycle;
                    const fit =
                      median === null || p85 === null
                        ? "No data"
                        : p85 <= workingDays
                          ? "Fits"
                          : median <= workingDays
                            ? "Risky, consider splitting"
                            : "Too big, split it";
                    return (
                      <li key={r.points} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-3 py-2">
                        <span className="text-2xl font-medium tabular-nums">
                          {r.points}
                          <span className="ml-1 text-sm font-normal text-dim">pt</span>
                        </span>
                        <span>
                          <span className="font-medium">{n < 5 ? `${fit}, on little evidence` : fit}</span>
                          <span className="block text-sm text-dim">
                            Median {formatDays(median)}, 85% within {formatDays(p85)}, {nText(n)}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-dim">No estimated tickets have finished yet.</p>
              )}
            </DialogButton>
            <DialogButton
              label="The numbers"
              title="The numbers behind this"
              mark={<SourceMark from="jira" />}
              variant="drawer"
            >
              <p className="max-w-[70ch]">
                {hasHistory
                  ? `The team should finish ${plan.low} to ${plan.high} points, most likely ${plan.likely}. This uses each person’s finished work over the last ${jiraDays(s.settings)} days and the days they are in.`
                  : "No one has enough finished, estimated work yet, so there is no team range."}
              </p>
              {syncNote(s.settings) && <p className="mt-3 max-w-[70ch]">{syncNote(s.settings)}</p>}
            </DialogButton>
          </>
        }
      />
      <div className="grid gap-4">
        {!s.issues.length && (
          <Empty title="No Jira data synced yet">
            Available days come from presence. <TextLink href="/settings">Connect Jira in Settings</TextLink> to get
            point estimates.
          </Empty>
        )}
        {hasHistory && sel.sprintId !== null && (
          <Panel>
            <LoadBar load={load} likely={plan.likely} high={plan.high} over={load > plan.high} />
            <p className="mt-3">
              {plural(load, "point")} {running ? "left" : "planned"}. The team usually finishes about {plan.likely} in
              this time{plan.unassigned > 0 && `. ${plural(plan.unassigned, "point")} not assigned to anyone yet`}.
              <SourceMark from="jira" />
            </p>
          </Panel>
        )}
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <Panel
            title={
              <>
                Who can take what
                <SourceMark from="jira" />
              </>
            }
          >
            <ul className="-my-3 divide-y divide-line">
              {rows.map((m) => {
                return (
                  <li
                    key={m.memberId}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[11rem_minmax(0,1fr)_12rem]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Initials name={names.get(m.memberId) ?? ""} />
                      <div className="min-w-0">
                        <Link href={`/people/${m.memberId}`} className="font-medium hover:underline">
                          {names.get(m.memberId)}
                        </Link>
                        <p className="whitespace-nowrap text-sm text-dim">
                          {m.availableDays === m.workingDays
                            ? "Here throughout"
                            : `In ${m.availableDays} of ${m.workingDays} days`}
                        </p>
                      </div>
                    </div>
                    <div className="order-last col-span-2 sm:order-none sm:col-span-1">
                      <LoadBar load={m.assigned} likely={m.likely} high={m.high} scale={max} over={false} />
                    </div>
                    <span className="text-right font-medium tabular-nums">
                      {loadFacts(m, sel.sprintId !== null, unit)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Panel>
          <Panel title="What to change">
            {plan.advice.length ? (
              <ul className="-my-3 divide-y divide-line">
                {plan.advice.slice(0, 4).map((a) => (
                  <li key={a.title + a.detail} className="py-3">
                    <p className="font-medium">
                      <TicketText text={a.title} links={links} />
                      {a.from && <SourceMark from={a.from} />}
                    </p>
                    <p className="text-sm text-dim">
                      <TicketText text={a.detail} links={links} />
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-dim">Nothing. This looks good.</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
