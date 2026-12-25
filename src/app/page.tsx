import type { Metadata } from "next";
import Link from "next/link";
import { LoadBar, TextLink } from "@/components/charts";
import { buttonClass, Empty, Fold, PageHead, Panel, PRESENCE_META } from "@/components/ui";
import {
  type Attention,
  type Health,
  headcount,
  inDays,
  needsYou,
  sprintHealth,
  sprintWords,
  teamGroups,
  todayText,
  workItems,
} from "@/lib/brief";
import { addDays, dayRange, formatDay, toDay, today } from "@/lib/dates";
import { connectedSources, lastGoodSyncs, lastSyncs, loadSnapshot } from "@/lib/db";
import { freshness } from "@/lib/freshness";
import { isWorkingDay } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { type Member, type PresenceStatus, WORKING_STATUSES } from "@/lib/types";
import { select } from "./planner/select";
import { CopyButton } from "./standup/copy";
import { SyncLine } from "./sync-line";

export const metadata: Metadata = { title: "Today" };

const ON: Record<PresenceStatus, string> = {
  office: "bg-office text-panel",
  remote: "bg-remote text-panel",
  vacation: "bg-vacation text-[#0f2022]",
  sick: "bg-sick text-panel",
  other: "bg-other text-panel",
};
const TONE: Record<Health, string> = {
  good: "bg-good-soft",
  tight: "bg-warn-soft",
  over: "bg-bad-soft",
  unknown: "bg-panel",
};

function Item({ item }: { item: Attention }) {
  const body = (
    <>
      <span className="block font-medium">{item.title}</span>
      <span className="block text-sm text-dim">{item.detail}</span>
    </>
  );
  const cls = "block py-3 hover:underline underline-offset-2";
  return (
    <li>
      {item.external ? (
        <a href={item.href} target="_blank" rel="noreferrer" className={cls}>
          {body}
        </a>
      ) : (
        <Link href={item.href} className={cls}>
          {body}
        </Link>
      )}
    </li>
  );
}

/** A row of person tiles: the status colour when marked, dashed when not. */
function Tiles({
  members,
  marked,
  label,
  className,
}: {
  members: Member[];
  marked: Map<number, PresenceStatus>;
  label: string;
  className: string;
}) {
  return (
    <ul aria-label={label} className={`${className} grid grid-cols-3 gap-2 xl:grid-cols-6`.trim()}>
      {members.map((m) => {
        const st = marked.get(m.id);
        return (
          <li key={m.id} className="min-w-0">
            <Link
              href={`/people/${m.id}`}
              className={`flex h-20 flex-col justify-between rounded-lg p-2 sm:h-28 sm:p-4 ${st ? ON[st] : "border-2 border-dashed border-dim"}`}
            >
              <span className="line-clamp-2 break-words text-base font-medium leading-tight sm:text-xl">{m.name}</span>
              <span className="whitespace-nowrap max-sm:text-sm">{st ? PRESENCE_META[st].label : "Not marked"}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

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
  const count = headcount(s, now);
  const groups = teamGroups(s, now);
  const marked = new Map(s.presence.filter((p) => p.day === now).map((p) => [p.memberId, p.status]));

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

  const next = select(s);
  const items = needsYou(
    s,
    hasWork && next.sprintId !== null && next.sprintId !== active?.id
      ? { name: next.name, plan: planSprint(s, next) }
      : null,
  );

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
        title={count.title}
        sub={formatDay(now, { weekday: "long", day: "numeric", month: "long" })}
        actions={
          <>
            <CopyButton text={todayText(now, count, sprint, workItems(s), groups)} />
            {hasWork && (
              <Link href="/standup" className={buttonClass.primary}>
                Start standup
              </Link>
            )}
          </>
        }
      />
      {fresh && <SyncLine updated={fresh.updated} failed={fresh.failed} />}
      {groups.length === 0 ? (
        <Tiles members={members} marked={marked} label="Roll call" className="mb-4" />
      ) : (
        <ul aria-label="Roll call by group" className="mb-4 space-y-2">
          {groups.map((g) => (
            <li key={g.name}>
              <Fold title={g.title}>
                <Tiles members={g.members} marked={marked} label={g.name} className="" />
              </Fold>
            </li>
          ))}
        </ul>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {plan && sprint ? (
          <Panel tone={TONE[health]} title={sprint.title} actions={<TextLink href="/planner">Plan next</TextLink>}>
            <LoadBar load={load} likely={plan.likely} high={plan.high} over={health === "over"} />
            <p className="mt-3">
              {sprint.left}
              {health !== "unknown" && ` The team usually finishes about ${plan.likely} in that time.`}
            </p>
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

        <Panel title={items.length ? "Needs you" : "Nothing needs you right now"} className="max-lg:order-first">
          {items.length > 0 && (
            <ul className="-my-3 divide-y divide-line">
              {items.slice(0, 3).map((x) => (
                <Item key={x.href} item={x} />
              ))}
            </ul>
          )}
          {items.length > 3 && (
            <details className="mt-3 border-t border-line pt-3">
              <summary className="text-sm font-medium">{items.length - 3} more</summary>
              <ul className="mt-1 divide-y divide-line">
                {items.slice(3).map((x) => (
                  <Item key={x.href} item={x} />
                ))}
              </ul>
            </details>
          )}
        </Panel>
      </div>
      {away.length > 0 && (
        <p className="mt-4 px-1 text-dim">
          Away soon:{" "}
          {away.map(({ m, from, n }, i) => (
            <span key={m.id}>
              {i > 0 && ", "}
              <Link href={`/presence?month=${from.slice(0, 7)}`} className="text-ink hover:underline">
                {m.name}
              </Link>{" "}
              from {formatDay(from)} for {inDays(n)}
            </span>
          ))}
          .
        </p>
      )}
    </>
  );
}
