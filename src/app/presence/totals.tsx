import { countStatuses } from "@/lib/metrics";
import { PRESENCE, type PresenceCount, type PresenceStatus } from "@/lib/types";
import type { Words } from "./board";
import { type Cells, type Day, keyOf, type Person } from "./cells";

export function Totals({
  month,
  days,
  members,
  cells,
  year,
  today,
  words: w,
  presence,
}: {
  /** The month's name, which the first line starts with. */
  month: string;
  days: Day[];
  members: Person[];
  cells: Cells;
  year: PresenceCount[];
  today: string;
  words: Words;
  presence: Record<PresenceStatus, string>;
}) {
  const statusName = (s: PresenceStatus) => (s === "other" ? w.otherShort : presence[s]);
  const working = days.filter((d) => d.working).map((d) => d.day);
  return (
    <>
      <p className="mb-3 text-sm text-dim">{w.totalsSub(month)}</p>
      <ul className="divide-y divide-line">
        {members.map((m) => {
          const { counts, unmarked } = countStatuses(working, (day) => cells[keyOf(m.id, day)], today);
          const long = year.find((y) => y.memberId === m.id);
          return (
            <li key={m.id} className="py-3 first:pt-0 last:pb-0">
              <p className="font-medium">
                <bdi>{m.name}</bdi>
              </p>
              <dl className="mt-1 grid grid-cols-3 gap-x-3 gap-y-1 text-sm">
                {[...PRESENCE.map((s) => [statusName(s), counts[s]] as const), [w.unmarked, unmarked] as const].map(
                  ([label, n]) => (
                    <div key={label} className="flex items-baseline gap-1.5">
                      <dt className="text-dim">{label}</dt>
                      <dd className="font-medium tabular-nums">{n}</dd>
                    </div>
                  ),
                )}
              </dl>
              {long && (
                <dl className="mt-1 grid grid-cols-3 gap-x-3 gap-y-1 text-sm text-dim">
                  {PRESENCE.map((s) => (
                    <div key={s} className="flex items-baseline gap-1.5">
                      <dt>{statusName(s)}</dt>
                      <dd className="tabular-nums">{long.counts[s]}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
