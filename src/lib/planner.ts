import type { Snapshot, SprintPlan } from "./types";
/** Plan for an inclusive day range. sprintId selects which issues count as already assigned. */
export function planSprint(s: Snapshot, opts: { start: string; end: string; sprintId: number | null }, now?: Date): SprintPlan { throw new Error("not implemented"); }
