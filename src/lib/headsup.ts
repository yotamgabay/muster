/**
 * Heads-ups for the monkey helper: which one to show, and what the browser remembers about it.
 * Pure and client-safe. The rules that find the items are in headsup-rules.ts.
 */
import { isDay } from "./dates";

export type HeadsUpKind = "retro" | "failed" | "blocked" | "review" | "unowned";
/** Most urgent kinds first; used to order items of the same level. */
export const KIND_ORDER: HeadsUpKind[] = ["retro", "failed", "blocked", "review", "unowned"];

export interface HeadsUp {
  /** Starts with the data set's name, so sample and live items never mix. */
  id: string;
  kind: HeadsUpKind;
  /** 2 is worse: it is shown again the same day when it gets there. */
  level: 1 | 2;
  text: string;
  /** What the one button says, and where it goes: a Muster page, a Jira or GitHub link, or the sample dialog. */
  action: string;
  href: string;
  /** Pages where the current page already shows this, so the monkey stays quiet there. */
  shownOn: string[];
}

/** What the browser remembers. Days are local "YYYY-MM-DD" strings. */
export interface Memory {
  /** Item id -> the highest level it has been shown at. */
  seen: Record<string, number>;
  /** Item id -> the day "Later" was chosen for it. */
  later: Record<string, string>;
  /** Item ids dismissed for good. */
  dismissed: string[];
  /** The item shown last. */
  current: string;
  /** The day a new, unseen item was last shown. */
  newDay: string;
}

export const HEADS_UP_KEY = "muster_headsup";
/** How often the monkey asks again while the page is visible. */
export const HEADS_UP_EVERY_MS = 5 * 60_000;
/** Each part of the memory keeps this many of its newest entries. */
export const MEMORY_KEEP = 200;

export const EMPTY_MEMORY: Memory = { seen: {}, later: {}, dismissed: [], current: "", newDay: "" };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Keeps the newest entries: an object keeps its keys in the order they were added. */
const keepNewest = <T>(obj: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(obj).slice(-MEMORY_KEEP));

/** Sets a key as the newest entry, so that a repeated key moves to the end. */
const withKey = <T>(obj: Record<string, T>, key: string, value: T): Record<string, T> =>
  keepNewest({ ...Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key)), [key]: value });

/** Reads the memory from what localStorage holds. Anything that is not the memory reads as empty. */
export function readMemory(raw: string | null): Memory {
  let data: unknown;
  try {
    data = JSON.parse(raw ?? "null");
  } catch {
    return { ...EMPTY_MEMORY };
  }
  if (!isRecord(data)) return { ...EMPTY_MEMORY };
  const seen: Record<string, number> = isRecord(data.seen)
    ? Object.fromEntries(Object.entries(data.seen).filter((e): e is [string, 1 | 2] => e[1] === 1 || e[1] === 2))
    : {};
  const later: Record<string, string> = isRecord(data.later)
    ? Object.fromEntries(Object.entries(data.later).filter((e): e is [string, string] => isDay(e[1])))
    : {};
  const dismissed = Array.isArray(data.dismissed)
    ? data.dismissed.filter((x): x is string => typeof x === "string")
    : [];
  return {
    seen: keepNewest(seen),
    later: keepNewest(later),
    dismissed: dismissed.slice(-MEMORY_KEEP),
    current: typeof data.current === "string" ? data.current : "",
    newDay: typeof data.newDay === "string" ? data.newDay : "",
  };
}

/** The item has been shown now. Its level only rises; a new or worse item sets the day it was shown. */
export function note(mem: Memory, item: HeadsUp, day: string): Memory {
  const before = mem.seen[item.id];
  const fresh = before === undefined || item.level > before;
  return {
    ...mem,
    seen: withKey(mem.seen, item.id, Math.max(before ?? 0, item.level)),
    current: item.id,
    newDay: fresh ? day : mem.newDay,
  };
}

/** "Later": hidden for the rest of this day. */
export function later(mem: Memory, id: string, day: string): Memory {
  return { ...mem, later: withKey(mem.later, id, day) };
}

/** "Dismiss": hidden for good, whatever its level. */
export function dismiss(mem: Memory, id: string): Memory {
  return { ...mem, dismissed: [...mem.dismissed.filter((x) => x !== id), id].slice(-MEMORY_KEEP) };
}

/**
 * The one heads-up to show on this page today, or null. In order: an item that got worse; a new item, but only
 * when no new one has been shown today; the one shown last; any item shown before.
 */
export function pickHeadsUp(items: HeadsUp[], mem: Memory, day: string, path: string): HeadsUp | null {
  const open = items.filter(
    (x) => !mem.dismissed.includes(x.id) && mem.later[x.id] !== day && !x.shownOn.includes(path),
  );
  const worse = open.find((x) => {
    const was = mem.seen[x.id];
    return was !== undefined && x.level > was;
  });
  if (worse) return worse;
  if (mem.newDay !== day) {
    const fresh = open.find((x) => mem.seen[x.id] === undefined);
    if (fresh) return fresh;
  }
  const current = open.find((x) => x.id === mem.current);
  if (current) return current;
  return open.find((x) => mem.seen[x.id] !== undefined) ?? null;
}
