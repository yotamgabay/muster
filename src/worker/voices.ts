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

/** Shorter voices are coughs and "yes"es: too little to tell who it was, so they join the closest real one. */
const ENOUGH = 10;
/** How alike two voices must be to count as one person when the number of people is not known. */
const ALIKE = 0.65;

const cosine = (a: number[], b: number[]) => {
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

interface Group {
  sum: number[];
  members: number[];
}
/** Joins the two most alike groups again and again, until `people` are left or nothing is alike enough. */
export function group(locals: Local[], people: number): number[] {
  const all = locals.map((l, i) => ({ sum: unit(l.print).map((x) => x * Math.sqrt(l.seconds)), members: [i] }));
  let groups: Group[] = all.filter((_, i) => (locals[i]?.seconds ?? 0) >= ENOUGH);
  if (groups.length < Math.max(1, people)) groups = all;
  while (groups.length > Math.max(1, people)) {
    let best: [Group, Group] | null = null;
    let likeness = people ? -2 : ALIKE;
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

/** Numbers voices in the order they are first heard. */
export function toTurns(locals: Local[], people: number): Turn[] {
  const groups = group(locals, people);
  const turns = locals
    .flatMap((l, i) => l.turns.map((t) => ({ ...t, speaker: groups[i] ?? 0 })))
    .sort((a, b) => a.start - b.start);
  const order = [...new Set(turns.map((t) => t.speaker))];
  return turns.map((t) => ({ ...t, speaker: order.indexOf(t.speaker) }));
}
