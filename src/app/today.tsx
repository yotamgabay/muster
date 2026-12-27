import Link from "next/link";
import { Bar } from "@/components/charts";
import { type From, SourceMark } from "@/components/source";
import { TicketText } from "@/components/ticket-text";
import { buttonClass, Info, Initials, PRESENCE_META } from "@/components/ui";
import { type Attention, inDays, type TeamGroup, type TeamRow } from "@/lib/brief";
import { type PresenceStatus, WORKING_STATUSES } from "@/lib/types";
import { LETTER } from "./presence/cells";

const DOT: Record<Attention["kind"], string> = {
  blocked: "bg-accent",
  review: "bg-review",
  slow: "bg-vacation",
  load: "bg-vacation",
  thin: "bg-other",
  unmarked: "border border-dim",
};
/** Where each kind of item comes from. Presence items come from neither system. */
const FROM: Record<Attention["kind"], From | null> = {
  blocked: "jira",
  review: "github",
  slow: "jira",
  load: "jira",
  thin: null,
  unmarked: null,
};
const ACTION: Record<Attention["kind"], string> = {
  blocked: "Open ticket",
  slow: "Open ticket",
  review: "Open pull request",
  load: "Open sprint",
  thin: "Open presence",
  unmarked: "Mark today",
};
/** The short word that says what kind of item it is. Presence items have none. */
const CHIP: Partial<Record<Attention["kind"], { label: string; tone: string }>> = {
  blocked: { label: "Blocked", tone: "text-accent" },
  review: { label: "Review", tone: "" },
  slow: { label: "Slow", tone: "" },
};

/** Days on a short line: under a day says so, otherwise whole days. */
const short = (n: number) => (n < 0.75 ? "<1d" : `${Math.round(n)}d`);

/** Built from what the item says, so the key stays with the item when the list reorders. */
const attentionKey = (x: Attention) => `${x.kind}|${x.href}|${x.title}`;

function AttentionRow({
  item,
  links,
  scale,
}: {
  item: Attention;
  links?: Record<string, string>;
  /** The longest wait among all items, so the bars share one scale. The scale is at least a working week, so one short wait does not fill its bar. */
  scale: number;
}) {
  const from = FROM[item.kind];
  const chip = CHIP[item.kind];
  const days = item.days;
  const arrow = (
    <span role="img" aria-label={ACTION[item.kind]} title={ACTION[item.kind]} className="text-base leading-none">
      →
    </span>
  );
  return (
    <li className="flex min-w-0 items-center gap-3 py-2">
      {item.who ? (
        <span title={item.who} className="shrink-0">
          <Initials name={item.who} />
          <span className="sr-only">{item.who}</span>
        </span>
      ) : (
        <span className="grid size-9 shrink-0 place-items-center">
          <span aria-hidden className={`size-2.5 rounded-full ${DOT[item.kind]}`} />
        </span>
      )}
      <bdi className="min-w-0 flex-1 truncate" title={item.title}>
        <TicketText text={item.title} links={links} />
      </bdi>
      {chip && <span className={`shrink-0 rounded-md bg-sunk px-2 text-xs ${chip.tone}`}>{chip.label}</span>}
      {from && <SourceMark from={from} />}
      {days !== undefined && (
        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden sm:block">
            <Bar
              className="h-2 w-16"
              max={scale}
              label={inDays(days)}
              segments={[{ value: days, color: DOT[item.kind], title: inDays(days) }]}
            />
          </div>
          <span className="w-9 text-right text-sm tabular-nums">{short(days)}</span>
        </div>
      )}
      {item.external ? (
        <a
          href={item.href}
          target="_blank"
          rel="noreferrer"
          aria-label={ACTION[item.kind]}
          title={ACTION[item.kind]}
          className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-panel hover:border-ink"
        >
          {arrow}
        </a>
      ) : (
        <Link
          href={item.href}
          aria-label={ACTION[item.kind]}
          title={ACTION[item.kind]}
          className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-panel hover:border-ink"
        >
          {arrow}
        </Link>
      )}
    </li>
  );
}

/** Work and people to look at, most urgent first. The first five show; the rest fold away. `hidden` means some items sit in other panels. */
export function AttentionList({
  items,
  hidden,
  links,
}: {
  items: Attention[];
  hidden?: boolean;
  /** Jira keys to link, from ticketLinks. */
  links?: Record<string, string>;
}) {
  const scale = Math.max(5, ...items.map((x) => x.days ?? 0));
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold text-dim">Needs attention</h2>
      {items.length === 0 ? (
        <p className="text-dim">{hidden ? "Nothing else needs you right now" : "Nothing needs you right now"}</p>
      ) : (
        <div className="rounded-[10px] border border-line bg-panel px-4 shadow-card">
          <ul className="divide-y divide-line">
            {items.slice(0, 5).map((x) => (
              <AttentionRow key={attentionKey(x)} item={x} links={links} scale={scale} />
            ))}
          </ul>
          {items.length > 5 && (
            <details className="mt-2 pb-2">
              <summary className="cursor-pointer text-sm font-medium">{items.length - 5} more</summary>
              <ul className="divide-y divide-line">
                {items.slice(5).map((x) => (
                  <AttentionRow key={attentionKey(x)} item={x} links={links} scale={scale} />
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

/** How long the task has been under way, on one scale shared by the whole table, with the usual time as a tick. */
function TimeOnIt({
  age,
  usual,
  n,
  scale,
  over,
}: {
  age: number;
  usual: number | null;
  n: number;
  scale: number;
  over: boolean;
}) {
  const label = `${inDays(age)}${usual === null ? "" : `; similar work usually takes up to ${usual.toFixed(1)} days (${n} finished)`}`;
  const at = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
  return (
    <div className="flex items-center gap-2 whitespace-nowrap">
      <div role="img" aria-label={label} title={label} className="relative h-2 w-16 shrink-0 rounded-sm bg-sunk">
        <span
          className={`absolute inset-y-0 left-0 rounded-sm ${over ? "bg-accent" : "bg-brand"}`}
          style={{ width: at(age) }}
        />
        {usual !== null && <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: at(usual) }} />}
      </div>
      <span className="tabular-nums">{short(age)}</span>
    </div>
  );
}

/** Where someone is today, as a small badge on their avatar. An empty ring when not marked. */
function PresenceBadge({ status }: { status: PresenceStatus | null }) {
  const label = status ? PRESENCE_META[status].label : "Not marked";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full text-xs font-semibold leading-none ${
        status ? `border-2 border-panel ${PRESENCE_META[status].bg} ${LETTER[status]}` : "border border-dim bg-panel"
      }`}
    >
      {status && PRESENCE_META[status].letter}
    </span>
  );
}

/** Who is on the team and what each person has under way. Without Jira there is only the Person column. `where` is off on a day off with nobody marked. `mark` offers the presence page. */
export function TeamTable({
  rows,
  groups = [],
  work,
  where = true,
  mark,
}: {
  rows: TeamRow[];
  groups?: TeamGroup[];
  work: boolean;
  where?: boolean;
  mark?: boolean;
}) {
  const scale = Math.max(1, ...rows.flatMap((r) => (r.task ? [r.task.ageDays, r.usual ?? 0] : []))) * 1.05;
  const ticks = rows.some((r) => r.usual !== null);
  const cols = work ? 3 : 1;
  const bodies = groups.length
    ? groups.map((g) => ({
        key: g.name,
        title: g.title as string | null,
        rows: rows.filter((r) => g.members.some((m) => m.id === r.member.id)),
      }))
    : [{ key: "all", title: null, rows }];
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold text-dim">Team</h2>
          {ticks && <Info>The tick: 85% of similar finished work took this long or less.</Info>}
        </div>
        {mark && (
          <Link href="/presence" className={buttonClass.plain}>
            Mark today
          </Link>
        )}
      </div>
      <div className="overflow-x-auto rounded-[10px] border border-line bg-panel shadow-card">
        <table className="w-full text-sm">
          <thead className="text-left text-dim">
            <tr className="border-b border-line">
              <th className={`py-2 pl-4 font-medium ${work ? "pr-3" : "pr-4"}`}>Person</th>
              {work && (
                <>
                  <th className="whitespace-nowrap py-2 pr-3 font-medium">
                    Ticket
                    <SourceMark from="jira" />
                  </th>
                  <th className="py-2 pr-4 font-medium">Time</th>
                </>
              )}
            </tr>
          </thead>
          {bodies.map((b) => (
            <tbody key={b.key}>
              {b.title && (
                <tr className="bg-sunk">
                  <th colSpan={cols} className="py-1.5 pl-4 pr-4 text-left text-xs font-semibold text-dim">
                    {b.title}
                  </th>
                </tr>
              )}
              {b.rows.map((r) => (
                <tr
                  key={r.member.id}
                  className="border-b border-line last:border-0 [&:has(details[open])>td]:align-top"
                >
                  <td className={`whitespace-nowrap py-2 pl-4 ${work ? "pr-3" : "pr-4"}`}>
                    <Link
                      href={`/people/${r.member.id}`}
                      className="flex items-center gap-2 font-medium hover:underline"
                    >
                      <span className="relative shrink-0">
                        <Initials name={r.member.name} />
                        {where && <PresenceBadge status={r.status} />}
                      </span>
                      <bdi>{r.member.name}</bdi>
                      {where && r.status && !WORKING_STATUSES.includes(r.status) && (
                        <span className="text-xs font-normal text-dim">{PRESENCE_META[r.status].label}</span>
                      )}
                    </Link>
                  </td>
                  {work &&
                    (r.task ? (
                      <>
                        <td className="whitespace-nowrap py-2 pr-3">
                          <a
                            href={r.task.issue.url}
                            target="_blank"
                            rel="noreferrer"
                            title={r.task.issue.summary}
                            className="font-medium underline underline-offset-2"
                          >
                            {r.task.issue.key}
                          </a>
                          {r.task.blockedSince && <span className="block font-medium text-accent">Blocked</span>}
                          {r.others.length > 0 && (
                            <details className="mt-1">
                              <summary className="cursor-pointer text-dim hover:underline">
                                +{r.others.length} more
                              </summary>
                              <ul className="mt-1">
                                {r.others.map((f) => (
                                  <li key={f.issue.key} className="whitespace-nowrap">
                                    <a
                                      href={f.issue.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      title={f.issue.summary}
                                      className="font-medium underline underline-offset-2"
                                    >
                                      {f.issue.key}
                                    </a>
                                    {f.blockedSince && <span className="block font-medium text-accent">Blocked</span>}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </td>
                        <td className="py-2 pr-4">
                          <TimeOnIt age={r.task.ageDays} usual={r.usual} n={r.n} scale={scale} over={r.over} />
                        </td>
                      </>
                    ) : (
                      <td colSpan={2} className="py-2 pr-4 text-dim">
                        No ticket
                      </td>
                    ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
