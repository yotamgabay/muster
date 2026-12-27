import type { Metadata } from "next";
import Link from "next/link";
import { Burndown, LoadBar, TextLink } from "@/components/charts";
import { SourceMark } from "@/components/source";
import { buttonClass, Empty, Info, PageHead, Panel } from "@/components/ui";
import {
  burndown,
  type Health,
  headcount,
  isCount,
  needsYou,
  sprintHealth,
  sprintWords,
  teamGroups,
  teamRows,
  todayText,
  unsaid,
  workItems,
} from "@/lib/brief";
import { dayRange, formatDay, toDay, today } from "@/lib/dates";
import { connectedSources, lastGoodSyncs, lastSyncs, loadSnapshot } from "@/lib/db";
import { freshness } from "@/lib/freshness";
import { amount, isWorkingDay, sizing, withoutPoints } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { ticketLinks } from "@/lib/tickets";
import { CopyButton } from "./standup/copy";
import { SyncLine } from "./sync-line";
import { AttentionList, TeamTable } from "./today";

export const metadata: Metadata = { title: "Today" };

/** The sprint's health as a short chip. Unknown health shows none. */
const HEALTH_CHIP: Record<Health, { word: string; tone: string } | null> = {
  good: { word: "On track", tone: "" },
  tight: { word: "Tight", tone: "text-review" },
  over: { word: "Too much", tone: "text-accent" },
  unknown: null,
};

export default function TodayPage() {
  const s = loadSnapshot();
  // The sprint card counts tickets or estimated days, never story points.
  const counted = withoutPoints(s);
  const members = s.members.filter((m) => m.active);
  if (!members.length) {
    return (
      <>
        <PageHead title="Welcome to Muster" />
        <Empty title="Start with the people you lead">
          <TextLink href="/settings">Connect Jira</TextLink> to pull them in, or{" "}
          <TextLink href="/team/manage">add them by hand</TextLink>.
        </Empty>
      </>
    );
  }
  const fresh = freshness(connectedSources(), lastSyncs(), lastGoodSyncs());
  const now = today();
  const clock = new Date();
  const count = headcount(s, now);
  const groups = teamGroups(s, now);

  const hasWork = s.issues.length > 0;
  const active = s.sprints.find((x) => x.state === "active" && x.endAt);
  const due = active?.endAt ? toDay(new Date(active.endAt)) : now;
  // An overrunning sprint is planned for today only.
  const overrunning = due < now;
  const end = overrunning ? now : due;
  const plan = active && hasWork ? planSprint(counted, { start: now, end, sprintId: active.id }) : null;
  const left = plan ? dayRange(now, end).filter((d) => isWorkingDay(s, null, d)).length : 0;
  const load = plan ? Math.round((plan.assigned + plan.unassigned) * 10) / 10 : 0;
  const health = plan ? sprintHealth(plan) : "unknown";
  const { unit } = sizing(counted);
  const sprint = plan && active ? sprintWords(active.name, plan, left, unit) : null;
  const over = Math.max(0, load - (plan?.likely ?? 0));

  const all = needsYou(s, null);
  const rows = teamRows(s, clock);
  const items = unsaid(all, rows);
  const sprintBurn = active && hasWork ? burndown(counted, active, clock) : null;
  // No projection when the health is unknown or the sprint is overrunning.
  const projecting = plan !== null && health !== "unknown" && !overrunning;

  return (
    <>
      <PageHead
        title="Today"
        sub={`${formatDay(now, { weekday: "long", day: "numeric", month: "long" })} · ${count.title}`}
        actions={
          <>
            <CopyButton text={todayText(now, count, sprint, workItems(s), groups)} />
            <Link href="/meetings?new=1" className={buttonClass.plain}>
              Record meeting
            </Link>
            {hasWork && (
              <Link href="/standup" className={buttonClass.primary}>
                Start standup
              </Link>
            )}
          </>
        }
      />
      {fresh && <SyncLine updated={fresh.updated} failed={fresh.failed} />}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-4">
          <AttentionList items={items} hidden={all.length > items.length} links={ticketLinks(s.issues)} />
          <TeamTable
            rows={rows}
            groups={groups}
            work={hasWork}
            where={isCount(count)}
            mark={all.some((x) => x.kind === "unmarked")}
          />
        </div>

        <div className="min-w-0 space-y-4">
          {plan && sprint && active ? (
            <Panel
              title={
                <>
                  {active.name}
                  <SourceMark from="jira" />
                </>
              }
              actions={<TextLink href="/planner">Plan next</TextLink>}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p>
                  <span className="text-3xl font-semibold tabular-nums">{load}</span>{" "}
                  {amount(load, unit).slice(String(load).length + 1)} left
                </p>
                {HEALTH_CHIP[health] && (
                  <span className={`rounded-md bg-sunk px-2 text-xs ${HEALTH_CHIP[health].tone}`}>
                    {HEALTH_CHIP[health].word}
                  </span>
                )}
                {health !== "unknown" && (
                  <Info>The team usually finishes about {amount(plan.likely, unit)} in that time.</Info>
                )}
              </div>
              <p className="text-sm text-dim">{left}d to go</p>
              <div className="mt-3">
                <LoadBar load={load} likely={plan.likely} high={plan.high} over={health === "over"} unit={unit} />
              </div>
              {sprintBurn && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium">Burndown</summary>
                  <div className="mt-3">
                    <Burndown
                      total={sprintBurn.total}
                      ideal={sprintBurn.ideal}
                      actual={sprintBurn.actual}
                      carry={projecting ? over : null}
                      unit={unit}
                    />
                  </div>
                </details>
              )}
            </Panel>
          ) : hasWork ? (
            <Panel
              title={
                <>
                  No sprint is running
                  <SourceMark from="jira" />
                </>
              }
            >
              <TextLink href="/planner">Plan the next one</TextLink>
            </Panel>
          ) : (
            <Panel title="Connect Jira to see your sprint" note="Presence works without it.">
              <TextLink href="/settings">Open Settings</TextLink>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
