import type { MeetingLine, MeetingPoint } from "@/lib/types";

/** Seconds a line is taken to last on its own, so a long pause does not paint a long block. */
export const CAP = 8;

export interface Block {
  n: number;
  from: number;
  to: number;
}
export interface Lane {
  name: string;
  share: number;
  blocks: Block[];
  unchecked?: boolean;
}
export interface Lanes {
  end: number;
  lanes: Lane[];
  talk: number;
}
export interface Marker {
  id: number;
  n: number;
  kind: "todo" | "decision";
  text: string;
  at: number;
  row: number;
}

/**
 * Who spoke when. A block runs from a line's start to the next line's start, or CAP seconds on when the next
 * line comes later. One lane per name, so two voices with the same name share a lane, unless one is not checked:
 * then it has a lane of its own, marked unchecked.
 */
export function lanes(
  lines: MeetingLine[],
  names: Map<number, string>,
  seconds: number,
  unchecked?: Set<number>,
): Lanes {
  const timed = lines.filter((l): l is MeetingLine & { at: number } => l.at !== null).sort((a, b) => a.at - b.at);
  const byName = new Map<string, { name: string; blocks: Block[]; len: number; unchecked?: true }>();
  let talk = 0;
  let last = 0;
  timed.forEach((l, i) => {
    const at = l.at;
    const cap = at + CAP;
    const next = timed[i + 1]?.at;
    const to = next === undefined ? (seconds > at && seconds < cap ? seconds : cap) : Math.min(next, cap);
    const name = names.get(l.voiceId) ?? "";
    const flag = unchecked?.has(l.voiceId) ? true : undefined;
    const key = flag ? `${name}\u0000unchecked` : name;
    const lane = byName.get(key) ?? { name, blocks: [], len: 0, unchecked: flag };
    byName.set(key, lane);
    lane.blocks.push({ n: l.n, from: at, to });
    lane.len += to - at;
    talk += to - at;
    last = Math.max(last, to);
  });
  return {
    end: Math.max(seconds, last),
    lanes: [...byName.values()].map((lane) => ({
      name: lane.name,
      share: talk ? Math.round((100 * lane.len) / talk) : 0,
      blocks: lane.blocks,
      ...(lane.unchecked ? { unchecked: true as const } : {}),
    })),
    talk,
  };
}

/**
 * The decisions and tasks that have a time, numbered in order of that time. Each gets a row (0 to 2) so that
 * markers close together do not sit on each other.
 */
export function markers(points: MeetingPoint[], lines: MeetingLine[], end: number): Marker[] {
  const at = new Map(lines.map((l) => [l.n, l.at]));
  const found = points
    .filter((p): p is MeetingPoint & { kind: "todo" | "decision" } => p.kind === "todo" || p.kind === "decision")
    .flatMap((p) => {
      const t = p.line === null ? undefined : at.get(p.line);
      return typeof t === "number" ? [{ p, t }] : [];
    })
    .sort((a, b) => a.t - b.t || a.p.id - b.p.id);
  const lastAt = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  const gap = 0.03 * end;
  return found.map(({ p, t }, i) => {
    let row = lastAt.findIndex((x) => t - x >= gap);
    if (row < 0) row = lastAt.indexOf(Math.min(...lastAt));
    lastAt[row] = t;
    return { id: p.id, n: i + 1, kind: p.kind, text: p.text, at: t, row };
  });
}

/** The line being heard and the window of at most nine lines around it. current is -1 before the first line. */
export function around(lines: { at: number | null }[], time: number) {
  let current = -1;
  lines.forEach((l, i) => {
    if (l.at !== null && l.at <= time + 0.05) current = i;
  });
  const from = Math.max(0, current - 3);
  return { current, from, to: from + 9 };
}
