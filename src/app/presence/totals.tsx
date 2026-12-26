import { PRESENCE_META } from "@/components/ui";
import { countStatuses } from "@/lib/metrics";
import { PRESENCE, type PresenceCount, type PresenceStatus } from "@/lib/types";
import { type Cells, type Day, keyOf, type Person } from "./cells";

const statusName = (s: PresenceStatus) => (s === "other" ? "Other" : PRESENCE_META[s].label);

export function Totals({
  month,
  days,
  members,
  cells,
  year,
  today,
}: {
  /** The month's name, which the first line starts with. */
  month: string;
  days: Day[];
  members: Person[];
  cells: Cells;
  year: PresenceCount[];
  today: string;
}) {
  const working = days.filter((d) => d.working).map((d) => d.day);
  return (
    <>
      <p className="mb-3 text-sm text-dim">{month} and the last 12 months</p>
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
                {[...PRESENCE.map((s) => [statusName(s), counts[s]] as const), ["Unmarked", unmarked] as const].map(
                  ([label, n]) => (
                    <div key={label} className="flex items-baseline gap-1.5">
                      <dt className="text-dim">{label}</dt>
                      <dd className="font-medium tabular-nums">{n}</dd>
                    </div>
                  ),
                )}
              </dl>
              {long && (
                <p className="mt-1 text-sm text-dim">
                  12 months: {PRESENCE.map((s) => `${statusName(s).toLowerCase()} ${long.counts[s]}`).join(", ")}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
