/** Finds out who speaks when. Works in blocks, so a two-hour meeting needs no more memory than a short one. */

export interface Turn {
  start: number;
  end: number;
  speaker: number;
}
/** One voice within one block: what it sounds like and when it was on. */
export interface Local {
  print: number[];
  seconds: number;
  turns: Omit<Turn, "speaker">[];
}

/** A print is taken of each short window of speech, so a change of speaker is noticed quickly. */
const WINDOW = 1.5;
const HOP = 0.75;
/** How alike windows of one block must be, on average, to be taken as one voice. */
const SAME = 0.3;

/** `start` to `end` is listened to; the voice found there counts from `from` to `to`, so no moment has two. */
export function windows(speech: { start: number; end: number }[]) {
  return speech.flatMap(({ start, end }) => {
    const n = Math.max(1, Math.ceil((end - start - WINDOW) / HOP) + 1);
    return Array.from({ length: n }, (_, k) => {
      const at = Math.max(start, Math.min(start + k * HOP, end - WINDOW));
      return {
        start: at,
        end: Math.min(end, at + WINDOW),
        from: k === 0 ? start : start + k * HOP + (WINDOW - HOP) / 2,
        to: k === n - 1 ? end : start + (k + 1) * HOP + (WINDOW - HOP) / 2,
      };
    });
  });
}

/** Shorter voices are coughs and "yes"es: too little to tell who it was, so they join the closest real one. */
export const ENOUGH = 15;
/** How alike two voices must be to count as one person when the number of people is not known. */
const ALIKE = 0.65;

export const cosine = (a: number[], b: number[]) => {
  let [dot, aa, bb] = [0, 0, 0];
  for (const [i, x] of a.entries()) {
    const y = b[i] ?? 0;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  return dot / (Math.sqrt(aa * bb) || 1);
};
const unit = (v: number[]) => {
  const size = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / size);
};

/** One voice from several: each print counts as much as the time it was heard. Null when there is none. */
export function blend(parts: { print: number[]; seconds: number }[]): { print: number[]; seconds: number } | null {
  const first = parts[0];
  if (!first) return null;
  // Prints of another length come from another model, so they cannot be added to these.
  const same = parts.filter((p) => p.print.length === first.print.length);
  let sum = first.print.map(() => 0);
  let seconds = 0;
  for (const p of same) {
    const u = unit(p.print);
    sum = sum.map((x, k) => x + (u[k] ?? 0) * p.seconds);
    seconds += p.seconds;
  }
  return { print: unit(sum), seconds };
}

/** The voices within one block. Joins the two most alike sets of windows until no two are alike enough. */
export function cluster(prints: { from: number; to: number; print: number[] }[], same = SAME): Local[] {
  const units = prints.map((p) => unit(p.print));
  // near[i][j] is the sum of the likeness of every pair between the two sets, which only needs adding up to merge.
  const near = units.map((a) => Float64Array.from(units, (b) => a.reduce((s, x, k) => s + x * (b[k] ?? 0), 0)));
  const sets = prints.map((_, i) => [i]);
  const live = new Set(sets.keys());
  const at = (i: number, j: number) => near[i]?.[j] ?? 0;
  while (live.size > 1) {
    let best: [number, number] | null = null;
    let likeness = same;
    const all = [...live];
    for (const [x, i] of all.entries())
      for (const j of all.slice(x + 1)) {
        const c = at(i, j) / ((sets[i]?.length ?? 1) * (sets[j]?.length ?? 1));
        if (c > likeness) [best, likeness] = [[i, j], c];
      }
    if (!best) break;
    const [i, j] = best;
    const merged = units.map((_, k) => at(i, k) + at(j, k));
    merged[i] = at(i, i) + 2 * at(i, j) + at(j, j);
    for (const k of live) {
      const row = near[k];
      const own = near[i];
      if (row && own) row[i] = own[k] = merged[k] ?? 0;
    }
    sets[i]?.push(...(sets[j] ?? []));
    live.delete(j);
  }
  return [...live].map((i) => {
    const members = (sets[i] ?? []).toSorted((a, b) => a - b);
    const turns: Local["turns"] = [];
    for (const m of members) {
      const p = prints[m];
      const last = turns.at(-1);
      if (!p) continue;
      if (last && p.from <= last.end + 0.05) last.end = Math.max(last.end, p.to);
      else turns.push({ start: p.from, end: p.to });
    }
    return {
      print: (units[i] ?? []).map((_, k) => members.reduce((s, m) => s + (units[m]?.[k] ?? 0), 0)),
      seconds: turns.reduce((s, t) => s + t.end - t.start, 0),
      turns,
    };
  });
}

interface Group {
  sum: number[];
  members: number[];
}
/** Joins the two most alike groups again and again, until `people` are left or nothing is alike enough. */
export function group(locals: Local[], people: number, alike = ALIKE): number[] {
  const all = locals.map((l, i) => ({ sum: unit(l.print).map((x) => x * Math.sqrt(l.seconds)), members: [i] }));
  let groups: Group[] = all.filter((_, i) => (locals[i]?.seconds ?? 0) >= ENOUGH);
  if (groups.length < Math.max(1, people)) groups = all;
  while (groups.length > Math.max(1, people)) {
    let best: [Group, Group] | null = null;
    let likeness = people ? -2 : alike;
    for (const [i, a] of groups.entries())
      for (const b of groups.slice(i + 1)) {
        const c = cosine(a.sum, b.sum);
        if (c > likeness) [best, likeness] = [[a, b], c];
      }
    if (!best) break;
    const [a, b] = best;
    a.sum = a.sum.map((x, i) => x + (b.sum[i] ?? 0));
    a.members.push(...b.members);
    groups = groups.filter((g) => g !== b);
  }
  return locals.map((l, i) => {
    const own = groups.findIndex((g) => g.members.includes(i));
    if (own >= 0) return own;
    const near = groups.map((g) => cosine(g.sum, l.print));
    return near.indexOf(Math.max(...near));
  });
}

export interface Tell {
  turns: Turn[];
  /** Per speaker number: what that voice sounds like, or null when it was heard for too little time. */
  prints: ({ print: number[]; seconds: number } | null)[];
}
/** Who speaks when, and what each speaker sounds like. Speakers are numbered in the order they are first heard. */
export function tell(locals: Local[], people: number, alike = ALIKE): Tell {
  const groups = group(locals, people, alike);
  const found = locals
    .flatMap((l, i) => l.turns.map((t) => ({ ...t, speaker: groups[i] ?? 0 })))
    .sort((a, b) => a.start - b.start);
  const order = [...new Set(found.map((t) => t.speaker))];
  const prints = order.map((g) => blend(locals.filter((l, i) => groups[i] === g && l.seconds >= ENOUGH)));
  return { turns: found.map((t) => ({ ...t, speaker: order.indexOf(t.speaker) })), prints };
}

/** Numbers voices in the order they are first heard. */
export function toTurns(locals: Local[], people: number, alike = ALIKE): Turn[] {
  return tell(locals, people, alike).turns;
}

/**
 * A turn shorter than `min` seconds, between two turns of one other speaker, is taken to be that speaker: a flip of
 * voice that short is a cough or a word of someone else. Turns of one speaker that then touch are joined.
 */
export function smooth(turns: Turn[], min = 1): Turn[] {
  const sorted = turns.toSorted((a, b) => a.start - b.start).map((t) => ({ ...t }));
  for (let i = 1; i < sorted.length - 1; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    const next = sorted[i + 1];
    if (!prev || !cur || !next) continue;
    if (cur.end - cur.start < min && prev.speaker === next.speaker && cur.speaker !== prev.speaker)
      cur.speaker = prev.speaker;
  }
  const out: Turn[] = [];
  for (const t of sorted) {
    const last = out.at(-1);
    if (last && last.speaker === t.speaker && t.start <= last.end + 0.05) last.end = Math.max(last.end, t.end);
    else out.push({ ...t });
  }
  return out;
}
