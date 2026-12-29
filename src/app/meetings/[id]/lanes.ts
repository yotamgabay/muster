import type { MeetingLine, MeetingPoint } from "@/lib/types";

/** Seconds a line is taken to last on its own, so a long pause does not paint a long block. */
export const CAP = 8;
/** How many bars a lane's waveform has over the whole meeting. */
export const BARS = 260;

export interface Block {
  n: number;
  from: number;
  to: number;
}
export interface Lane {
  name: string;
  share: number;
  /** How long this lane is heard: the sum of its block lengths. */
  seconds: number;
  /** The ids of the voices in this lane. */
  voices: number[];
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
  /** "mark" is a moment the lead marked while recording; its id is negative and its text is the screen's to say. */
  kind: "todo" | "decision" | "question" | "mark";
  text: string;
  at: number;
  /** The line a mark fell on. */
  line?: number | null;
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
  const byName = new Map<
    string,
    { name: string; voices: Set<number>; blocks: Block[]; len: number; unchecked?: true }
  >();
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
    const lane = byName.get(key) ?? { name, voices: new Set<number>(), blocks: [], len: 0, unchecked: flag };
    byName.set(key, lane);
    lane.voices.add(l.voiceId);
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
      seconds: lane.len,
      voices: [...lane.voices],
      blocks: lane.blocks,
      ...(lane.unchecked ? { unchecked: true as const } : {}),
    })),
    talk,
  };
}

/** The tasks, decisions and questions that have a time, and the lead's marks, in order of that time. */
export function markers(points: MeetingPoint[], lines: MeetingLine[], marks: number[] = []): Marker[] {
  const at = new Map(lines.map((l) => [l.n, l.at]));
  const found: Marker[] = points.flatMap((p) => {
    const t = p.line === null ? undefined : at.get(p.line);
    return p.kind !== "change" && typeof t === "number" ? [{ id: p.id, kind: p.kind, text: p.text, at: t }] : [];
  });
  const marked: Marker[] = marks.map((mark, i) => {
    // The last line that had started by then.
    let on: MeetingLine | undefined;
    for (const l of lines) if (l.at !== null && l.at <= mark && l.at >= (on?.at ?? 0)) on = l;
    return { id: -(i + 1), kind: "mark", text: "", at: mark, line: on?.n ?? null };
  });
  return [...found, ...marked].sort((a, b) => a.at - b.at || a.id - b.id);
}

/**
 * The SVG path of a lane's bars between two times, in a box 1000 wide and 30 high. A block too short to hold a
 * bar's sample still gets one bar.
 */
export function wave(blocks: Pick<Block, "from" | "to">[], end: number, from: number, to: number): string {
  if (!(end > 0)) return "M0 0";
  const bars = new Set<number>();
  for (const b of blocks) {
    let i = Math.max(0, Math.ceil((b.from / end) * BARS - 0.5));
    let held = false;
    for (; i < BARS && ((i + 0.5) / BARS) * end < b.to; i++) {
      bars.add(i);
      held = true;
    }
    if (!held) bars.add(Math.min(BARS - 1, Math.floor((b.from / end) * BARS)));
  }
  let d = "";
  for (const i of [...bars].sort((a, b) => a - b)) {
    const q = ((i + 0.5) / BARS) * end;
    if (q < from || q >= to) continue;
    const h = 3 + 10 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.61));
    d += `M${(((i + 0.5) / BARS) * 1000).toFixed(1)} ${(15 - h).toFixed(1)}V${(15 + h).toFixed(1)}`;
  }
  return d || "M0 0";
}

/** Marks, sorted by time, that are within 1.5% of the meeting of a group's first one. They are drawn side by side. */
export function groupMarks<T extends { at: number }>(marks: T[], end: number): T[][] {
  const groups: T[][] = [];
  for (const m of marks) {
    const group = groups.at(-1);
    if (group?.[0] && m.at - group[0].at <= end * 0.015) group.push(m);
    else groups.push([m]);
  }
  return groups;
}

/** The moment before or after this position, from times in order. A second of slack, so a press moves on. */
export function step(times: number[], pos: number, dir: "prev" | "next"): number | undefined {
  return dir === "prev" ? times.findLast((t) => t < pos - 1) : times.find((t) => t > pos + 1);
}
