import Link from "next/link";
import { buttonClass, Initials, PresenceTag } from "@/components/ui";
import { type Attention, inDays, type TeamGroup, type TeamRow } from "@/lib/brief";

type Tone = "brand" | "accent" | "office" | "review" | "remote";
export interface StatCard {
  tone: Tone;
  value: string;
  label: string;
}

/** The edge and the number share one colour, written out in full so Tailwind can find both classes. */
const CARD: Record<Tone, { edge: string; text: string }> = {
  brand: { edge: "border-t-brand", text: "text-brand" },
  accent: { edge: "border-t-accent", text: "text-accent" },
  office: { edge: "border-t-office", text: "text-office" },
  review: { edge: "border-t-review", text: "text-review" },
  remote: { edge: "border-t-remote", text: "text-remote" },
};

/** Square cards with a coloured top edge. A null card is missing data and is not shown. */
export function StatCards({ cards }: { cards: (StatCard | null)[] }) {
  const shown = cards.filter((c): c is StatCard => c !== null);
  if (!shown.length) return null;
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none">
      {shown.map((c) => (
        <li
          key={c.label}
          className={`rounded-none border border-line border-t-[3px] bg-panel p-3 ${CARD[c.tone].edge}`}
        >
          <p className={`text-3xl font-semibold tabular-nums ${CARD[c.tone].text}`}>{c.value}</p>
          <p className="text-xs text-dim">{c.label}</p>
        </li>
      ))}
    </ul>
  );
}

const DOT: Record<Attention["kind"], string> = {
  blocked: "bg-accent",
  review: "bg-review",
  slow: "bg-vacation",
  load: "bg-vacation",
  thin: "bg-other",
  unmarked: "border border-dim",
};
const ACTION: Record<Attention["kind"], string> = {
  blocked: "Open task",
  slow: "Open task",
  review: "Open pull request",
  load: "Open sprint",
  thin: "Open presence",
  unmarked: "Mark today",
};

/** Built from what the item says, so the key stays with the item when the list reorders. */
const attentionKey = (x: Attention) => `${x.kind}|${x.href}|${x.title}`;

function AttentionRow({ item }: { item: Attention }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${DOT[item.kind]}`} />
      <div className="min-w-0 flex-1">
        <bdi className="block break-words font-semibold">{item.title}</bdi>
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

/** Work and people to look at, most urgent first. The first five show; the rest fold away. */
export function AttentionList({ items }: { items: Attention[] }) {
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold text-dim">Needs attention</h2>
      {items.length === 0 ? (
        <p className="text-dim">Nothing needs you right now</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {items.slice(0, 5).map((x) => (
              <AttentionRow key={attentionKey(x)} item={x} />
            ))}
          </ul>
          {items.length > 5 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-sm font-medium">{items.length - 5} more</summary>
              <ul className="divide-y divide-line">
                {items.slice(5).map((x) => (
                  <AttentionRow key={attentionKey(x)} item={x} />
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

/** Who is where, and what each person has under way. Without Jira there are only the first two columns. */
export function TeamTable({ rows, groups = [], work }: { rows: TeamRow[]; groups?: TeamGroup[]; work: boolean }) {
  const scale = Math.max(1, ...rows.flatMap((r) => (r.task ? [r.task.ageDays, r.usual ?? 0] : []))) * 1.05;
  const ticks = rows.some((r) => r.usual !== null);
  const cols = work ? 5 : 2;
  const bodies = groups.length
    ? groups.map((g) => ({
        key: g.name,
        title: g.title as string | null,
        rows: rows.filter((r) => g.members.some((m) => m.id === r.member.id)),
      }))
    : [{ key: "all", title: null, rows }];
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold text-dim">Team</h2>
      <div className="overflow-x-auto">
        <table className={`w-full text-sm ${work ? "min-w-[680px]" : ""}`}>
          <thead className="text-left text-dim">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 font-medium">Person</th>
              <th className="py-2 pr-3 font-medium">Where</th>
              {work && (
                <>
                  <th className="py-2 pr-3 font-medium">Task</th>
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
                <tr key={r.member.id} className="border-b border-line last:border-0">
                  <td className="whitespace-nowrap py-2 pr-3">
                    <Link
                      href={`/people/${r.member.id}`}
                      className="flex items-center gap-2 font-medium hover:underline"
                    >
                      <Initials name={r.member.name} />
                      <bdi>{r.member.name}</bdi>
                    </Link>
                  </td>
                  <td className="py-2 pr-3">
                    <PresenceTag status={r.status} />
                  </td>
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
                          {r.more > 0 && (
                            <Link href={`/people/${r.member.id}`} className="block text-dim hover:underline">
                              +{r.more} more
                            </Link>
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
