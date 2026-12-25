import { addDays } from "@/lib/dates";
import type { PresenceStatus } from "@/lib/types";

export interface Day {
  day: string;
  num: number;
  initial: string;
  long: string;
  working: boolean;
  holiday: string | null;
  /** Name of a Hebrew day that stays a working day. Null when `holiday` is set. */
  label: string | null;
  today: boolean;
}
/** A run of days with one name. `off` runs are days off; the others are labels on working days. */
export interface NamedRun {
  from: string;
  to: string;
  name: string;
  off: boolean;
}
export type Person = { id: number; name: string };
/** null is the eraser. */
export type Brush = PresenceStatus | null;
export type Cells = Record<string, PresenceStatus | undefined>;
/** One square of the board. */
export type Target = { memberId: number; day: string };
export type Patch = { targets: Target[]; status: Brush };

export const keyOf = (memberId: number, day: string) => `${memberId}:${day}`;

export function applyPatch(cells: Cells, { targets, status }: Patch): Cells {
  const next = { ...cells };
  for (const t of targets)
    if (status) next[keyOf(t.memberId, t.day)] = status;
    else delete next[keyOf(t.memberId, t.day)];
  return next;
}

/** Statuses only go on working days; clearing works anywhere. */
export const paintable = (day: Day, status: Brush) => status === null || day.working;

/** The named days, in order. Adjacent days with the same name and kind become one run. */
export function namedDays(days: Day[]): NamedRun[] {
  const runs: NamedRun[] = [];
  for (const d of days) {
    const name = d.holiday ?? d.label;
    if (!name) continue;
    const off = d.holiday !== null;
    const last = runs.at(-1);
    if (last && last.name === name && last.off === off && addDays(last.to, 1) === d.day) last.to = d.day;
    else runs.push({ from: d.day, to: d.day, name, off });
  }
  return runs;
}

/** Letter colour per status. Yellow needs dark ink in the light theme. */
export const LETTER: Record<PresenceStatus, string> = {
  office: "text-panel",
  remote: "text-panel",
  vacation: "text-ink dark:text-panel",
  sick: "text-panel",
  other: "text-panel",
};
