import type { IssueFlow, MemberStats, PresenceCount, SizeRow, Snapshot, WeekPoint } from "./types";

const todo = (): never => { throw new Error("not implemented"); };
/** A person's working days (fractional, 1 = one full calendar day that was a working day for them) between two instants. memberId null = no personal days off applied. */
export function workingDaysBetween(s: Snapshot, memberId: number | null, from: string, to: string): number { return todo(); }
/** One entry per issue that ever entered a dev status, or finished. */
export function issueFlows(s: Snapshot, now?: Date): IssueFlow[] { return todo(); }
/** Inclusive days. Only work finished in the range counts; inProgress is current. One entry per active member. */
export function memberStats(s: Snapshot, start: string, end: string, now?: Date): MemberStats[] { return todo(); }
export function presenceCounts(s: Snapshot, start: string, end: string): PresenceCount[] { return todo(); }
export function weeklyTrend(s: Snapshot, start: string, end: string, memberId?: number): WeekPoint[] { return todo(); }
export function sizeTable(s: Snapshot, start: string, end: string, memberId?: number): SizeRow[] { return todo(); }
