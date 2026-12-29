import { en } from "../strings/en";
import { addDays, formatDay, toDay } from "./dates";
import type { SyncRun } from "./types";

type Source = SyncRun["source"];
type Words = typeof en.today.fresh;
const NAME: Record<Source, string> = { jira: "Jira", github: "GitHub" };

export function syncFailed(sources: Source[], words: Words = en.today.fresh): string {
  return words.failed(sources.map((s) => NAME[s]));
}

function when(at: Date, now: Date, words: Words): string {
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = toDay(at);
  const today = toDay(now);
  if (day === today) return words.today(time);
  if (day === addDays(today, -1)) return words.yesterday(time);
  const year = at.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return words.on(formatDay(day, { day: "numeric", month: "short", year }, words.locale), time);
}

/**
 * What Today says about its data. `good` holds the last successful run per source, `last` the last run of any kind.
 * A failure never moves the time forward: the line shows when the data was last good.
 */
export function freshness(
  connected: Source[],
  last: SyncRun[],
  good: SyncRun[],
  now = new Date(),
  words: Words = en.today.fresh,
): { updated: string; failed: string | null } | null {
  if (!connected.length) return null;
  const synced = connected.flatMap((s) => {
    const run = good.find((r) => r.source === s);
    return run ? [{ s, at: new Date(run.finishedAt) }] : [];
  });
  const missing = connected.filter((s) => !synced.some((x) => x.s === s));
  let updated: string;
  if (!synced.length) updated = words.notYet;
  else if (!missing.length) {
    const oldest = synced.reduce((a, b) => (b.at.getTime() < a.at.getTime() ? b : a));
    updated = words.updated(when(oldest.at, now, words));
  } else {
    // Only one of two has ever synced: name each side.
    updated = synced.map((x) => words.sourceUpdated(NAME[x.s], when(x.at, now, words))).join(", ");
    updated += `, ${missing.map((s) => words.sourceNotYet(NAME[s])).join(", ")}`;
  }
  const failedSources = connected.filter((s) => last.find((r) => r.source === s)?.ok === false);
  return { updated, failed: failedSources.length ? syncFailed(failedSources, words) : null };
}
