import type { Metadata } from "next";
import Link from "next/link";
import { Burndown, LoadBar, TextLink } from "@/components/charts";
import { buttonClass, Empty, PageHead, Panel } from "@/components/ui";
import {
  burndown,
  headcount,
  inDays,
  isCount,
  needsYou,
  plural,
  reviewStat,
  sprintHealth,
  sprintWords,
  stuckCount,
  teamGroups,
  teamRows,
  todayText,
  workItems,
} from "@/lib/brief";
import { addDays, dayRange, formatDay, toDay, today } from "@/lib/dates";
import { connectedSources, lastGoodSyncs, lastSyncs, loadSnapshot } from "@/lib/db";
import { freshness } from "@/lib/freshness";
import { issueFlows, isWorkingDay } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { WORKING_STATUSES } from "@/lib/types";
import { select } from "./planner/select";
import { CopyButton } from "./standup/copy";
import { SyncLine } from "./sync-line";
import { AttentionList, type StatCard, StatCards, TeamTable } from "./today";

export const metadata: Metadata = { title: "Today" };

export default function TodayPage() {
  const s = loadSnapshot();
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
  const marked = new Map(s.presence.filter((p) => p.day === now).map((p) => [p.memberId, p.status]));
  const remote = members.filter((m) => marked.get(m.id) === "remote").length;

  const hasWork = s.issues.length > 0;
  const active = s.sprints.find((x) => x.state === "active" && x.endAt);
  const due = active?.endAt ? toDay(new Date(active.endAt)) : now;
  // An overrunning sprint is planned for today only.
  const overrunning = due < now;
  const end = overrunning ? now : due;
  const plan = active && hasWork ? planSprint(s, { start: now, end, sprintId: active.id }) : null;
  const left = plan ? dayRange(now, end).filter((d) => isWorkingDay(s, null, d)).length : 0;
  const load = plan ? plan.assigned + plan.unassigned : 0;
  const health = plan ? sprintHealth(plan) : "unknown";
  const sprint = plan && active ? sprintWords(active.name, plan, left) : null;
  const over = Math.max(0, load - (plan?.likely ?? 0));

  const next = select(s);
  const items = needsYou(
    s,
    hasWork && next.sprintId !== null && next.sprintId !== active?.id
      ? { name: next.name, plan: planSprint(s, next) }
      : null,
  );

  const flows = issueFlows(s, clock);
  const review = reviewStat(s, flows, clock);
  const reviewSince =
    review?.direction === "up" && review.before !== null
      ? `, up from ${review.before.toFixed(1)} a month ago`
      : review?.direction === "down" && review.before !== null
        ? `, down from ${review.before.toFixed(1)} a month ago`
        : review?.direction === "steady"
          ? ", same as a month ago"
          : "";
  const stuck = hasWork ? stuckCount(s, clock) : 0;
  const cards: (StatCard | null)[] = [
    isCount(count)
      ? {
          tone: "brand",
          value: String(count.here),
          label: `in today of ${count.total}${remote ? `, ${remote} remote` : ""}`,
        }
      : null,
    hasWork
      ? {
          tone: stuck ? "accent" : "office",
          value: String(stuck),
          label: stuck === 1 ? "task stuck" : "tasks stuck",
        }
      : null,
    plan && health !== "unknown"
      ? {
          tone: over ? "review" : "office",
          value: String(over),
          label: `${over === 1 ? "point" : "points"} over in ${active?.name}`,
        }
      : null,
    review
      ? {
          tone: "remote",
          value: review.now.toFixed(1),
          label: `days in review, median of ${review.n}${reviewSince}`,
        }
      : null,
  ];
  const sprintBurn = active && hasWork ? burndown(s, active, clock) : null;
  // No projection when the health is unknown or the sprint is overrunning.
  const projecting = plan !== null && health !== "unknown" && !overrunning;

  const until = addDays(now, 14);
  const away = members
    .flatMap((m) => {
      const days = s.presence
        .filter(
          (p) =>
            p.memberId === m.id &&
            p.day > now &&
            p.day <= until &&
            !WORKING_STATUSES.includes(p.status) &&
            isWorkingDay(s, null, p.day),
        )
        .map((p) => p.day)
        .sort();
      const from = days[0];
      return from ? [{ m, from, n: days.length }] : [];
    })
    .sort((a, b) => a.from.localeCompare(b.from));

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
          <StatCards cards={cards} />
          <AttentionList items={items} />
          <TeamTable rows={teamRows(s, clock)} groups={groups} work={hasWork} />
        </div>

        <div className="min-w-0 space-y-4">
          {plan && sprint ? (
            <Panel title={sprint.title} actions={<TextLink href="/planner">Plan next</TextLink>}>
              <p>
                <span className="text-3xl font-semibold tabular-nums">{load}</span> {load === 1 ? "point" : "points"}{" "}
                left
              </p>
              <p className="text-sm text-dim">{left ? plural(left, "working day") : "no working days"} to go</p>
              <div className="mt-3">
                <LoadBar load={load} likely={plan.likely} high={plan.high} over={health === "over"} />
              </div>
              {health !== "unknown" && (
                <p className="mt-3 text-sm">The team usually finishes about {plan.likely} in that time.</p>
              )}
            </Panel>
          ) : hasWork ? (
            <Panel title="No sprint is running">
              <TextLink href="/planner">Plan the next one</TextLink>
            </Panel>
          ) : (
            <Panel title="Connect Jira to see your sprint" note="Presence works without it.">
              <TextLink href="/settings">Open Settings</TextLink>
            </Panel>
          )}

          {sprintBurn && (
            <Panel title="Burndown">
              <Burndown
                total={sprintBurn.total}
                ideal={sprintBurn.ideal}
                actual={sprintBurn.actual}
                carry={projecting ? over : null}
              />
            </Panel>
          )}

          {away.length > 0 && (
            <Panel title="Away soon">
              <ul className="divide-y divide-line">
                {away.map(({ m, from, n }) => (
                  <li key={m.id} className="py-2">
                    <Link href={`/presence?month=${from.slice(0, 7)}`} className="font-medium hover:underline">
                      <bdi>{m.name}</bdi>
                    </Link>{" "}
                    <span className="text-sm text-dim">
                      from {formatDay(from)} for {inDays(n)}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
