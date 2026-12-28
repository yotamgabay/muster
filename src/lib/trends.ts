/** How pace and delivery times move over time. Pure: Snapshot in, points out. */
import { addDays, dayRange, toDay } from "./dates";
import { dist, firstSeen, isWorkingDay, jiraDays, sizing } from "./metrics";
import type { IssueFlow, Snapshot } from "./types";

/**
 * One reading per week, each covering the four weeks up to `day`. Single weeks jump around too
 * much to show a direction: one long task would look like a crash.
 */
export interface TrendPoint {
  day: string;
  /** Work finished per person in a full working week. Days off do not lower it. */
  pace: number | null;
  /** Median working days from start to done. */
  task: number | null;
  /** Median working days from pull request to merge, or review status to done for tickets with no linked pull request. */
  review: number | null;
  /** A ticket in the window has a linked pull request that gave review a number, so GitHub times part of it. */
  linked: boolean;
}
export type TrendKey = Exclude<keyof TrendPoint, "day" | "linked">;

const WINDOW = 28;
const STEP = 7;
const MIN_TASKS = 2;
const MIN_DAYS = 5;

const median = (values: (number | null)[]) => {
  const d = dist(values);
  return d.n >= MIN_TASKS ? d.median : null;
};

/** Oldest first, ending today. Pass the flows of the same snapshot; leave memberId out for the whole team. */
export function trend(s: Snapshot, flows: IssueFlow[], now: Date, memberId?: number): TrendPoint[] {
  const today = toDay(now);
  const oldest = addDays(today, 1 - jiraDays(s.settings));
  const people = s.members
    .filter((m) => m.jiraAccountId && (memberId === undefined ? m.active : m.id === memberId))
    .map((m) => ({ id: m.id, since: firstSeen(s, m.id, flows) }));
  const ids = new Set(people.map((p) => p.id));
  const sz = sizing(s);
  const done = flows.flatMap((flow) =>
    flow.doneAt && flow.memberId !== null && ids.has(flow.memberId)
      ? [{ flow, day: toDay(new Date(flow.doneAt)) }]
      : [],
  );

  const points: TrendPoint[] = [];
  for (let end = today; addDays(end, 1 - WINDOW) >= oldest; end = addDays(end, -STEP)) {
    const start = addDays(end, 1 - WINDOW);
    const window = done.filter((d) => d.day >= start && d.day <= end).map((d) => d.flow);
    const days = dayRange(start, end);
    const available = people.reduce(
      (n, p) => n + days.filter((d) => p.since !== null && d >= p.since && isWorkingDay(s, p.id, d)).length,
      0,
    );
    const finished = window.reduce((n, f) => n + (sz.of(f.issue) ?? 0), 0);
    const review = median(window.map((f) => f.reviewDays));
    points.push({
      day: end,
      pace: available >= MIN_DAYS ? (finished / available) * s.settings.workWeek.length : null,
      task: median(window.map((f) => f.cycleDays)),
      review,
      linked: review !== null && window.some((f) => f.pull && f.reviewDays !== null),
    });
  }
  return points.reverse();
}

export interface Change {
  now: number;
  /** The reading four weeks earlier, which shares no days with the latest one. */
  before: number | null;
  direction: "up" | "down" | "steady" | "unknown";
}

/** Latest reading against the one a month earlier. Under 10% counts as steady. */
export function change(points: TrendPoint[], key: TrendKey): Change | null {
  const now = points.at(-1)?.[key] ?? null;
  if (now === null) return null;
  const before = points.at(-1 - WINDOW / STEP)?.[key] ?? null;
  if (before === null || before === 0) return { now, before, direction: "unknown" };
  const ratio = now / before;
  return { now, before, direction: ratio > 1.1 ? "up" : ratio < 0.9 ? "down" : "steady" };
}
