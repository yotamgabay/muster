import { addDays, dayRange, isDay, toDay, today, weekStart } from "@/lib/dates";
import { firstWorkday } from "@/lib/metrics";
import type { Snapshot, Sprint } from "@/lib/types";

export const MAX_DAYS = 60;
export interface Selection {
  start: string;
  end: string;
  sprintId: number | null;
  name: string;
  capped: boolean;
  /** Jira has no dates for this sprint, so these are guessed. */
  estimated?: boolean;
}
export interface OpenSprint extends Selection {
  sprintId: number;
  active: boolean;
}

const day = (iso: string) => toDay(new Date(iso));
const cap = (start: string, end: string) => {
  const last = addDays(start, MAX_DAYS - 1);
  return { start, end: end > last ? last : end, capped: end > last };
};
export function fromSprint(x: Sprint): (Selection & { sprintId: number }) | null {
  if (!x.startAt || !x.endAt) return null;
  const start = day(x.startAt),
    end = day(x.endAt);
  return end < start ? null : { ...cap(start, end), sprintId: x.id, name: x.name };
}
/**
 * Active and future sprints, soonest first. Jira usually leaves future sprints undated until they
 * start, so those are assumed to follow the last dated one, each as long as the most recent sprint.
 */
export function openSprints(s: Snapshot): OpenSprint[] {
  const all = s.sprints.map((x) => ({ x, sel: fromSprint(x) }));
  const dated = all
    .flatMap(({ x, sel }) => (sel ? [{ ...sel, state: x.state }] : []))
    .sort((a, b) => a.start.localeCompare(b.start));
  const now = today();
  const out: OpenSprint[] = dated
    .filter((d) => d.state !== "closed")
    .map(({ state, ...d }) => {
      const active = state === "active";
      // Only open work is counted, so a running sprint must be compared with the days that are left.
      return { ...d, active, start: active && now > d.start && now <= d.end ? now : d.start };
    });
  const last = dated.at(-1);
  const length = last ? dayRange(last.start, last.end).length : 14;
  let start = last && last.end >= now ? addDays(last.end, 1) : fallback(s).start;
  for (const { x } of all.filter(({ x, sel }) => x.state === "future" && !sel).sort((a, b) => a.x.id - b.x.id)) {
    const end = addDays(start, length - 1);
    out.push({ start, end, sprintId: x.id, name: x.name, capped: false, estimated: true, active: false });
    start = addDays(end, 1);
  }
  return out;
}
function fallback(s: Snapshot): Selection {
  const start = addDays(weekStart(today(), firstWorkday(s.settings.workWeek)), 7);
  return { start, end: addDays(start, 13), sprintId: null, name: "Next two weeks", capped: false };
}
/** Custom from/to wins, then ?sprint=, then the next future sprint, the active one, or the next two weeks. */
export function select(s: Snapshot, q: { sprint?: unknown; from?: unknown; to?: unknown } = {}): Selection {
  if (isDay(q.from) && isDay(q.to) && q.from <= q.to) {
    return { ...cap(q.from, q.to), sprintId: null, name: "Custom dates" };
  }
  const open = openSprints(s);
  return open.find((x) => String(x.sprintId) === q.sprint) ?? open.find((x) => !x.active) ?? open[0] ?? fallback(s);
}
