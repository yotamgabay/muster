import { addDays, toDay, today } from "@/lib/dates";
import { dist, jiraDays } from "@/lib/metrics";
import type { IssueFlow, Settings } from "@/lib/types";

export type Search = Record<string, string | string[] | undefined>;
export const parseDays = (v: Search[string]) => (v === "60" ? 60 : v === "90" ? 90 : 30);
/** Widened in Settings since the last Jira sync, so the stored history is shorter than Settings says. */
const needsSync = (s: Settings) => s.jiraSyncedDays !== undefined && s.jiraSyncedDays < s.historyDays;
/** Warning for a range longer than the Jira history stored. The range ends today, so it starts before the oldest kept day only when `days` is larger. */
export const partialNote = (days: number, s: Settings) => {
  const kept = jiraDays(s);
  if (days <= kept) return null;
  return needsSync(s)
    ? `These figures are partial: the last Jira sync covered only ${kept} days. Sync Jira again.`
    : `These figures are partial: Settings keeps only ${kept} days of history.`;
};
/** Says to sync again where a widened window is shown but not yet synced. */
export const syncNote = (s: Settings) =>
  needsSync(s) ? `The last Jira sync covered only ${jiraDays(s)} days. Sync Jira again.` : null;
/** Inclusive range of `days` calendar days ending today (or ending `back` days earlier). */
export function lastDays(days: number, back = 0) {
  const end = addDays(today(), -back);
  return { start: addDays(end, -(days - 1)), end };
}
export type DoneFlow = IssueFlow & { doneDay: string };
/** Finished work in the range, newest first. */
export function finishedIn(flows: IssueFlow[], start: string, end: string): DoneFlow[] {
  return flows
    .flatMap((f) => (f.doneAt ? [{ ...f, doneDay: toDay(new Date(f.doneAt)) }] : []))
    .filter((f) => f.doneDay >= start && f.doneDay <= end)
    .sort((a, b) => b.doneDay.localeCompare(a.doneDay) || (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
}

export const median = (values: (number | null)[]) => dist(values).median;
export const nText = (n: number) => (n === 0 ? "none finished" : n < 5 ? `only ${n} finished` : `${n} finished`);
