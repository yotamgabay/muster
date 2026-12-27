import Link from "next/link";
import { type From, SourceMark } from "@/components/source";
import { TicketText } from "@/components/ticket-text";
import { buttonClass, Initials, PresenceTag } from "@/components/ui";
import { type Attention, inDays, type TeamGroup, type TeamRow } from "@/lib/brief";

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

/** Built from what the item says, so the key stays with the item when the list reorders. */
const attentionKey = (x: Attention) => `${x.kind}|${x.href}|${x.title}`;

function AttentionRow({ item, links }: { item: Attention; links?: Record<string, string> }) {
  const from = FROM[item.kind];
  return (
    <li className="flex items-center gap-3 py-3">
      <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${DOT[item.kind]}`} />
      <div className="min-w-0 flex-1">
        <bdi className="block break-words font-semibold">
          <TicketText text={item.title} links={links} />
          {from && <SourceMark from={from} />}
        </bdi>
        <p className="text-sm text-dim">{item.detail}</p>
      </div>
      {item.external ? (
        <a href={item.href} target="_blank" rel="noreferrer" className={`${buttonClass.plain} shrink-0`}>
          {ACTION[item.kind]}
        </a>
      ) : (
        <Link href={item.href} className={`${buttonClass.plain} shrink-0`}>
          {ACTION[item.kind]}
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
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold text-dim">Needs attention</h2>
      {items.length === 0 ? (
        <p className="text-dim">{hidden ? "Nothing else needs you right now" : "Nothing needs you right now"}</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {items.slice(0, 5).map((x) => (
              <AttentionRow key={attentionKey(x)} item={x} links={links} />
            ))}
          </ul>
          {items.length > 5 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-sm font-medium">{items.length - 5} more</summary>
              <ul className="divide-y divide-line">
                {items.slice(5).map((x) => (
                  <AttentionRow key={attentionKey(x)} item={x} links={links} />
                ))}
              </ul>
            </details>
          )}
        </>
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
          className={`absolute inset-y-0 left-0 rounded-sm ${over ? "bg-review" : "bg-brand"}`}
          style={{ width: at(age) }}
        />
        {usual !== null && <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: at(usual) }} />}
      </div>
      <span className="tabular-nums">{inDays(age)}</span>
    </div>
  );
}

/** Who is where, and what each person has under way. Without Jira there are only the first two columns. `where` is off on a day off with nobody marked. `mark` offers the presence page. */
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
  const cols = (work ? 4 : 1) + (where ? 1 : 0);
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
        <h2 className="text-xs font-semibold text-dim">Team</h2>
        {mark && (
          <Link href="/presence" className={buttonClass.plain}>
            Mark today
          </Link>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className={`w-full text-sm ${work ? "min-w-[680px]" : ""}`}>
          <thead className="text-left text-dim">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 font-medium">Person</th>
              {where && <th className="py-2 pr-3 font-medium">Where</th>}
              {work && (
                <>
                  <th className="whitespace-nowrap py-2 pr-3 font-medium">
                    Ticket
                    <SourceMark from="jira" />
                  </th>
                  <th className="py-2 pr-3 font-medium">Title</th>
                  <th className="py-2 font-medium">Time on it</th>
                </>
              )}
            </tr>
          </thead>
          {bodies.map((b) => (
            <tbody key={b.key}>
              {b.title && (
                <tr className="bg-sunk">
                  <th colSpan={cols} className="py-1.5 pr-3 text-left text-xs font-semibold text-dim">
                    {b.title}
                  </th>
                </tr>
              )}
              {b.rows.map((r) => (
                <tr
                  key={r.member.id}
                  className="border-b border-line last:border-0 [&:has(details[open])>td]:align-top"
                >
                  <td className="whitespace-nowrap py-2 pr-3">
                    <Link
                      href={`/people/${r.member.id}`}
                      className="flex items-center gap-2 font-medium hover:underline"
                    >
                      <Initials name={r.member.name} />
                      <bdi>{r.member.name}</bdi>
                    </Link>
                  </td>
                  {where && (
                    <td className="py-2 pr-3">
                      <PresenceTag status={r.status} />
                    </td>
                  )}
                  {work &&
                    (r.task ? (
                      <>
                        <td className="whitespace-nowrap py-2 pr-3">
                          <a
                            href={r.task.issue.url}
                            target="_blank"
                            rel="noreferrer"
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
                        <td className="w-full max-w-0 py-2 pr-3">
                          <bdi className="block truncate" title={r.task.issue.summary}>
                            {r.task.issue.summary}
                          </bdi>
                        </td>
                        <td className="py-2">
                          <TimeOnIt age={r.task.ageDays} usual={r.usual} n={r.n} scale={scale} over={r.over} />
                        </td>
                      </>
                    ) : (
                      <td colSpan={3} className="py-2 text-dim">
                        Nothing in progress
                      </td>
                    ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {ticks && <p className="mt-2 text-xs text-dim">The tick: 85% of similar finished work took this long or less.</p>}
    </section>
  );
}
