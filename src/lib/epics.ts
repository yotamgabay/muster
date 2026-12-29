import { addDays, toDay } from "./dates";
import type { Epic, EpicTicket } from "./types";

export interface EpicProgress {
  epic: Epic;
  done: number;
  doing: number;
  todo: number;
  total: number;
  /** Finished in the last 7 local days, today included. */
  recent: number;
  /** Not finished: in progress first, then to do, each by key. */
  planned: EpicTicket[];
  /** Finished, newest first. */
  finished: EpicTicket[];
}

const byKey = (a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key, undefined, { numeric: true });
const rank = (t: EpicTicket) => (t.statusCategory === "doing" ? 0 : 1);

/** Each epic with its children by status category. Open epics first, then done ones; each by key. */
export function epicProgress(epics: Epic[], tickets: EpicTicket[], now: Date): EpicProgress[] {
  const today = toDay(now);
  const since = addDays(today, -6);
  const rows = epics.map((epic): EpicProgress => {
    const mine = tickets.filter((t) => t.epicKey === epic.key);
    const finished = mine
      .filter((t) => t.statusCategory === "done")
      .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? "") || byKey(a, b));
    const planned = mine
      .filter((t) => t.statusCategory !== "done")
      .sort((a, b) => rank(a) - rank(b) || byKey(a, b));
    const recent = finished.filter((t) => {
      if (!t.finishedAt) return false;
      const day = toDay(new Date(t.finishedAt));
      return day >= since && day <= today;
    }).length;
    return {
      epic,
      done: finished.length,
      doing: mine.filter((t) => t.statusCategory === "doing").length,
      todo: mine.filter((t) => t.statusCategory === "todo").length,
      total: mine.length,
      recent,
      planned,
      finished,
    };
  });
  return rows.sort(
    (a, b) =>
      Number(a.epic.statusCategory === "done") - Number(b.epic.statusCategory === "done") || byKey(a.epic, b.epic),
  );
}
