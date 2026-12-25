import { Fold, PRESENCE_META } from "@/components/ui";
import { countStatuses } from "@/lib/metrics";
import { PRESENCE, type PresenceCount, type PresenceStatus } from "@/lib/types";
import { type Cells, type Day, keyOf, type Person } from "./cells";

const statusName = (s: PresenceStatus) => (s === "other" ? "Other" : PRESENCE_META[s].label);

export function Totals({
  days,
  members,
  cells,
  year,
  today,
}: {
  days: Day[];
  members: Person[];
  cells: Cells;
  year: PresenceCount[];
  today: string;
}) {
  const working = days.filter((d) => d.working).map((d) => d.day);
  return (
    <Fold title="Totals per person" note="This month and the last 12 months">
      <ul className="divide-y divide-line">
        {members.map((m) => {
          const { counts, unmarked } = countStatuses(working, (day) => cells[keyOf(m.id, day)], today);
          const long = year.find((y) => y.memberId === m.id);
          return (
            <li key={m.id} className="py-3 first:pt-0 last:pb-0">
              <p className="font-medium">{m.name}</p>
              <dl className="mt-1 grid grid-cols-3 gap-x-3 gap-y-1 text-sm sm:grid-cols-6">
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
    </Fold>
  );
}
