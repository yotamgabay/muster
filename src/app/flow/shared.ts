import { addDays, toDay, today } from "@/lib/dates";
import { dist, jiraDays } from "@/lib/metrics";
import type { IssueFlow, Settings } from "@/lib/types";
import { en } from "@/strings/en";

export type Search = Record<string, string | string[] | undefined>;
export const parseDays = (v: Search[string]) => (v === "60" ? 60 : v === "90" ? 90 : 30);
/** Widened in Settings since the last Jira sync, so the stored history is shorter than Settings says. */
const needsSync = (s: Settings) => s.jiraSyncedDays !== undefined && s.jiraSyncedDays < s.historyDays;
/** Warning for a range longer than the Jira history stored. The range ends today, so it starts before the oldest kept day only when `days` is larger. */
export const partialNote = (days: number, s: Settings, t = en.delivery) => {
  const kept = jiraDays(s);
  if (days <= kept) return null;
  return needsSync(s) ? t.partialSync(kept) : t.partial(kept);
};
/** Says to sync again where a widened window is shown but not yet synced. */
export const syncNote = (s: Settings, t = en.delivery) => (needsSync(s) ? t.sync(jiraDays(s)) : null);
/** "0.4 days", "12 days", "1 day", "–", in the page's words. Same numbers as formatDays. */
export function dayText(n: number | null, t = en.delivery): string {
  if (n === null) return t.dayWords.none;
  if (n < 0.05) return t.dayWords.less;
  const v = n < 10 ? Math.round(n * 10) / 10 : Math.round(n);
  return v === 1 ? t.dayWords.one : t.dayWords.days(v < 10 ? v.toFixed(1) : String(v));
}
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
