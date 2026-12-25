import type { PresenceStatus } from "@/lib/types";

export interface Day {
  day: string;
  num: number;
  initial: string;
  long: string;
  working: boolean;
  holiday: string | null;
  today: boolean;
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

/** Letter colour per status. Yellow needs dark ink in the light theme. */
export const LETTER: Record<PresenceStatus, string> = {
  office: "text-panel",
  remote: "text-panel",
  vacation: "text-ink dark:text-panel",
  sick: "text-panel",
  other: "text-panel",
};
