import type { Metadata } from "next";
import Link from "next/link";
import { LoadBar, TextLink } from "@/components/charts";
import { buttonClass, Empty, PageHead, Panel, PRESENCE_META } from "@/components/ui";
import { type Attention, type Health, inDays, needsYou, plural, sprintHealth } from "@/lib/brief";
import { addDays, dayRange, formatDay, toDay, today } from "@/lib/dates";
import { connectedSources, lastGoodSyncs, lastSyncs, loadSnapshot } from "@/lib/db";
import { freshness } from "@/lib/freshness";
import { isWorkingDay } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { type PresenceStatus, WORKING_STATUSES } from "@/lib/types";
import { select } from "./planner/select";
import { SyncLine } from "./sync-line";

export const metadata: Metadata = { title: "Today" };

const ON: Record<PresenceStatus, string> = {
  office: "bg-office text-panel",
  remote: "bg-remote text-panel",
  vacation: "bg-vacation text-[#0f2022]",
  sick: "bg-sick text-panel",
  other: "bg-other text-panel",
};
const SAYS: Record<Health, string> = {
  good: "is on track",
  tight: "is tight",
  over: "has too much in it",
  unknown: "",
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
  const workingDay = isWorkingDay(s, null, now);
  const holiday = s.holidays.find((h) => h.day === now);
  const marked = new Map(s.presence.filter((p) => p.day === now).map((p) => [p.memberId, p.status]));
  const here = members.filter((m) => {
    const x = marked.get(m.id);
    return x && WORKING_STATUSES.includes(x);
  }).length;
  const title =
    !workingDay && !marked.size
      ? holiday
        ? `Today is ${holiday.name}`
        : "Nobody is due in today"
      : `${here} of ${members.length} in today`;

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
        title={title}
        sub={formatDay(now, { weekday: "long", day: "numeric", month: "long" })}
        actions={
          hasWork && (
            <Link href="/standup" className={buttonClass.primary}>
              Start standup
            </Link>
          )
        }
      />
      {fresh && <SyncLine updated={fresh.updated} failed={fresh.failed} />}
      <ul aria-label="Roll call" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {members.map((m) => {
          const st = marked.get(m.id);
          return (
            <li key={m.id} className="min-w-0">
              <Link
                href={`/people/${m.id}`}
                className={`flex h-24 flex-col justify-between rounded-lg p-3 sm:h-28 sm:p-4 ${st ? ON[st] : "border-2 border-dashed border-dim"}`}
              >
                <span className="line-clamp-2 text-lg font-medium leading-tight sm:text-xl">{m.name}</span>
                <span>{st ? PRESENCE_META[st].label : "Not marked"}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {plan && active ? (
          <Panel
            tone={TONE[health]}
            title={health === "unknown" ? `${active.name} is running` : `${active.name} ${SAYS[health]}`}
            actions={<TextLink href="/planner">Plan next</TextLink>}
          >
            <LoadBar load={load} likely={plan.likely} high={plan.high} over={health === "over"} />
            <p className="mt-3">
              {plural(load, "point")} left and {left ? plural(left, "working day") : "no working days"} to go.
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

        <Panel title={items.length ? "Needs you" : "Nothing needs you right now"}>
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
