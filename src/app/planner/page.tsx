import type { Metadata } from "next";
import Link from "next/link";
import { Bar, Legend, LoadBar, TextLink } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { SourceMark } from "@/components/source";
import { TicketText } from "@/components/ticket-text";
import { Empty, Figure, figureClass, Info, Initials, Note, PageHead, Panel } from "@/components/ui";
import { plural } from "@/lib/brief";
import { dayRange, formatDay, formatDays, weekday } from "@/lib/dates";
import { connectedSources, getMode, lastGoodSyncs, lastSyncs, loadSnapshot } from "@/lib/db";
import { amount, jiraDays, memberStats, sizeTable, sizing } from "@/lib/metrics";
import { loadFacts, loadWords, planSprint } from "@/lib/planner";
import { ticketLinks } from "@/lib/tickets";
import type { Advice } from "@/lib/types";
import { lastDays, nText, type Search, syncNote } from "../flow/shared";
import { sprintGap } from "./gap";
import { RangeForm } from "./range-form";
import { MAX_DAYS, openSprints, select } from "./select";
import { TimeSpent } from "./time-spent";

export const metadata: Metadata = { title: "Sprint" };

/** The colour dot and the word for each kind of advice, so the tone never depends on colour alone. */
const TONE: Record<Advice["tone"], { dot: string; word: string }> = {
  warn: { dot: "bg-accent", word: "Warning" },
  info: { dot: "bg-remote", word: "Note" },
  good: { dot: "bg-brand", word: "Good" },
};

export default async function PlannerPage({ searchParams }: { searchParams: Promise<Search> }) {
  const q = await searchParams;
  const s = loadSnapshot();
  const sel = select(s, q);
  const links = ticketLinks(s.issues);
  const names = new Map(s.members.filter((m) => m.active).map((m) => [m.id, m.name]));
  const gap = sprintGap(s, {
    demo: getMode() === "demo",
    connected: connectedSources().includes("jira"),
    lastSync: lastSyncs().find((r) => r.source === "jira") ?? null,
    lastGood: lastGoodSyncs().find((r) => r.source === "jira") ?? null,
  });
  const missing = gap && (
    <Empty title={gap.title}>
      <TextLink href={gap.href}>{gap.label}</TextLink>
    </Empty>
  );
  if (!names.size) {
    return (
      <>
        <PageHead title="Sprint planner" />
        {missing && <div className="mb-4">{missing}</div>}
        <Empty title="No one on the team yet">
          <TextLink href="/team/manage">Add your people</TextLink>
        </Empty>
      </>
    );
  }
  const plan = planSprint(s, sel);
  const workingDays = dayRange(sel.start, sel.end).filter(
    (d) => s.settings.workWeek.includes(weekday(d)) && !s.holidays.some((h) => h.day === d),
  ).length;
  const max = Math.max(1, ...plan.members.map((m) => Math.max(m.high, m.assigned ?? 0)));
  const rows = [...plan.members].sort((a, b) =>
    (names.get(a.memberId) ?? "").localeCompare(names.get(b.memberId) ?? ""),
  );
  const history = lastDays(jiraDays(s.settings));
  const sizes = sizeTable(s, history.start, history.end);
  const hasHistory = plan.members.some((m) => m.basis !== "none");
  const load = Math.round((plan.assigned + plan.unassigned) * 10) / 10;
  const unit = sizing(s).unit;
  // Counting tickets, each person's usual time per ticket stands in for sizes.
  const typical = new Map(
    unit === "tickets" ? memberStats(s, history.start, history.end).map((x) => [x.memberId, x.cycle]) : [],
  );
  const shownSprint =
    s.sprints.find((x) => x.state === "active") ?? s.sprints.find((x) => x.id === sel.sprintId) ?? null;
  const verdict = !hasHistory
    ? "Not enough history to suggest a number yet"
    : sel.sprintId === null
      ? `Plan for about ${amount(plan.likely, unit)}`
      : loadWords(sel.name, load, plan, unit).verdict;
  const running = openSprints(s).some((x) => x.active && x.sprintId === sel.sprintId);
  const span = sel.start === sel.end ? formatDay(sel.start) : `${formatDay(sel.start)} to ${formatDay(sel.end)}`;

  return (
    <>
      <PageHead
        title={verdict}
        mark={sel.sprintId !== null && <SourceMark from="jira" />}
        sub={
          <>
            {running ? "What is left: " : ""}
            {span}, {plural(workingDays, "working day")}.
            {sel.capped && (
              <span className="ml-2">
                <Note label="Shortened">Shortened to {MAX_DAYS} days.</Note>
              </span>
            )}
            {sel.estimated && (
              <span className="ml-2">
                <Note label="Dates guessed">Jira has no dates for this sprint, so these are a guess.</Note>
              </span>
            )}
          </>
        }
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
            {unit !== "tickets" && (
              <DialogButton
                label="Ticket sizes"
                title="How long do estimates take?"
                mark={<SourceMark from="jira" />}
                variant="drawer"
              >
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
                          <span className={`text-2xl ${figureClass}`}>
                            {r.points}
                            <span className="ml-1 text-sm font-normal text-dim">d</span>
                          </span>
                          <span>
                            <span className="font-medium">{n > 0 && n < 5 ? `${fit}, on little evidence` : fit}</span>
                            {n > 0 && (
                              <span className="block text-sm text-dim">
                                Median {formatDays(median)}, 85% within {formatDays(p85)}, {nText(n)}
                              </span>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-dim">No estimated tickets have finished yet.</p>
                )}
              </DialogButton>
            )}
            <DialogButton
              label="The numbers"
              title="The numbers behind this"
              mark={<SourceMark from="jira" />}
              variant="drawer"
            >
              <p className="max-w-[70ch]">
                {hasHistory
                  ? `The team should finish ${plan.low} to ${amount(plan.high, unit)}, most likely ${plan.likely}. This uses each person’s finished work over the last ${jiraDays(s.settings)} days and the days they are in.`
                  : `No one has enough finished${unit === "tickets" ? "" : ", estimated"} work yet, so there is no team range.`}
              </p>
              {syncNote(s.settings) && <p className="mt-3 max-w-[70ch]">{syncNote(s.settings)}</p>}
            </DialogButton>
          </>
        }
      />
      <div className="grid gap-4">
        {missing}
        {hasHistory && sel.sprintId !== null && (
          <Panel>
            <div
              className={`mb-5 grid gap-3 ${plan.unassigned > 0 && plan.others > 0 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}
            >
              <Figure value={amount(load, unit)} label={running ? "left" : "planned"} />
              <Figure value={amount(plan.likely, unit)} label="usually" />
              {plan.unassigned > 0 && <Figure value={amount(plan.unassigned, unit)} label="unassigned" />}
              {plan.others > 0 && <Figure value={amount(plan.others, unit)} label="other assignees" />}
            </div>
            <LoadBar load={load} likely={plan.likely} high={plan.high} over={load > plan.high} unit={unit} />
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
            <Legend
              items={[
                ["size-3 rounded-sm bg-brand", "Assigned"],
                ["size-3 rounded-sm bg-dim", "Usual"],
              ]}
            />
            <ul className="-my-3 divide-y divide-line">
              {rows.map((m) => {
                const usual = typical.get(m.memberId);
                return (
                  <li
                    key={m.memberId}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[11rem_minmax(0,1fr)_12rem]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Initials name={names.get(m.memberId) ?? ""} />
                      <div className="min-w-0 tabular-nums">
                        <Link href={`/people/${m.memberId}`} className="font-medium hover:underline">
                          {names.get(m.memberId)}
                        </Link>
                        <p className="whitespace-nowrap text-sm text-dim">
                          {m.availableDays} / {plural(m.workingDays, "day")}
                        </p>
                        <Bar
                          className="mt-1 h-1.5 w-24"
                          max={m.workingDays}
                          label={`${m.availableDays} of ${plural(m.workingDays, "day")}`}
                          segments={[
                            {
                              value: m.availableDays,
                              color: "bg-ink",
                              title: `${m.availableDays} of ${plural(m.workingDays, "day")}`,
                            },
                          ]}
                        />
                        {usual && usual.median !== null && (
                          <p className="text-sm tabular-nums text-dim">
                            {formatDays(usual.median)} · {usual.n} timed
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="order-last col-span-2 sm:order-none sm:col-span-1">
                      <LoadBar load={m.assigned} likely={m.likely} high={m.high} scale={max} over={false} unit={unit} />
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
                  <li key={a.title + a.detail} className="flex items-center gap-3 py-3">
                    <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${TONE[a.tone].dot}`} />
                    <span className="sr-only">{TONE[a.tone].word}</span>
                    {a.memberId !== undefined && <Initials name={names.get(a.memberId) ?? ""} />}
                    <p className="min-w-0 flex-1 font-medium">
                      <TicketText text={a.title} links={links} />
                      {a.from && <SourceMark from={a.from} />}
                    </p>
                    <Info label="Details">
                      <TicketText text={a.detail} links={links} />
                    </Info>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-dim">✓ Nothing to change</p>
            )}
          </Panel>
        </div>
        {shownSprint && <TimeSpent s={s} sprintId={shownSprint.id} name={shownSprint.name} unit={unit} />}
      </div>
    </>
  );
}
