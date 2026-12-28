import type { Metadata } from "next";
import Link from "next/link";
import { Burndown, TextLink } from "@/components/charts";
import { SourceMark } from "@/components/source";
import { buttonClass, Empty, figureClass, Info, PageHead, Panel } from "@/components/ui";
import {
  awayAhead,
  burndown,
  type Health,
  headcount,
  isCount,
  needsYou,
  sprintHealth,
  sprintWords,
  teamGroups,
  todayPeople,
  todayText,
  waitingForReview,
  workItems,
} from "@/lib/brief";
import { dayRange, formatDay, toDay, today } from "@/lib/dates";
import { connectedSources, lastGoodSyncs, lastSyncs, loadSnapshot } from "@/lib/db";
import { freshness } from "@/lib/freshness";
import { amount, isWorkingDay, sizing } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { ticketLinks } from "@/lib/tickets";
import { CopyButton } from "./standup/copy";
import { SyncLine } from "./sync-line";
import { AwayCard, TodayTable } from "./today";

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
  const members = s.members.filter((m) => m.active);
  if (!members.length) {
    return (
      <>
        <PageHead title="Welcome to Troop" />
        <Empty title="Start with the people you lead">
          <div className="flex flex-wrap justify-center gap-4">
            <TextLink href="/settings">Connect Jira</TextLink>
            <TextLink href="/team/manage">Add people by hand</TextLink>
          </div>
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
  const plan = active && hasWork ? planSprint(s, { start: now, end, sprintId: active.id }) : null;
  const left = plan && !overrunning ? dayRange(now, end).filter((d) => isWorkingDay(s, null, d)).length : 0;
  const load = plan ? Math.round((plan.assigned + plan.unassigned) * 10) / 10 : 0;
  const health = plan ? sprintHealth(plan) : "unknown";
  const { unit } = sizing(s);
  const sprint = plan && active ? sprintWords(active.name, plan, left, unit) : null;
  const over = Math.max(0, load - (plan?.likely ?? 0));

  const items = needsYou(s, null);
  const people = todayPeople(s, clock);
  const work = hasWork || waitingForReview(s, clock).length > 0;
  const sprintBurn = active && hasWork ? burndown(s, active, clock) : null;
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

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_290px]">
        <TodayTable people={people} groups={groups} work={work} where={isCount(count)} links={ticketLinks(s.issues)} />

        <div className="min-w-0 space-y-4">
          {plan && sprint && active ? (
            <Panel
              title={
                <>
                  <bdi className="normal-case tracking-normal">{active.name}</bdi>
                  <SourceMark from="jira" />
                </>
              }
              actions={<TextLink href="/planner">Plan next</TextLink>}
            >
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className={`text-3xl ${figureClass}`}>{left}</span>
                <span className="text-sm text-dim">{left === 1 ? "day left" : "days left"}</span>
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p>{amount(load, unit)} left</p>
                {HEALTH_CHIP[health] && (
                  <span className={`rounded-md bg-sunk px-2 text-xs ${HEALTH_CHIP[health].tone}`}>
                    {HEALTH_CHIP[health].word}
                  </span>
                )}
                {health !== "unknown" && (
                  <Info>The team usually finishes about {amount(plan.likely, unit)} in that time.</Info>
                )}
              </div>
              {sprintBurn && (
                <div className="mt-4">
                  <Burndown
                    total={sprintBurn.total}
                    ideal={sprintBurn.ideal}
                    actual={sprintBurn.actual}
                    carry={projecting ? over : null}
                    unit={unit}
                  />
                </div>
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
            <Panel title="No Jira data synced yet">
              <TextLink href="/settings">Connect Jira in Settings</TextLink>
            </Panel>
          )}
          <AwayCard
            away={awayAhead(s, now)}
            day={now}
            thin={items.find((x) => x.kind === "thin")}
            mark={items.some((x) => x.kind === "unmarked")}
          />
        </div>
      </div>
    </>
  );
}
