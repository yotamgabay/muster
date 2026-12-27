/**
 * Scores who was said to speak when, against known speakers. Pure: no files, no models. See score-voices.ts.
 * Times are seconds. The score works in frames of 10 ms.
 */
import type { Turn } from "../src/worker/voices.ts";

/** A turn of the reference, as an RTTM file gives it: the speaker is named. */
export interface Ref {
  start: number;
  end: number;
  speaker: string;
}

const FRAME = 0.01;
/** The best match is found over every subset of the people, so there can be no more than this many. */
const MOST_PEOPLE = 16;

/** The SPEAKER lines of an RTTM file: `SPEAKER <file> <channel> <start> <duration> <ortho> <type> <speaker> ...`. */
export function parseRttm(text: string): Ref[] {
  return text.split("\n").flatMap((line) => {
    const f = line.trim().split(/\s+/);
    if (f[0] !== "SPEAKER" || f.length < 8) return [];
    const start = Number(f[3]);
    const duration = Number(f[4]);
    if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) return [];
    return [{ start, end: start + duration, speaker: f[7] ?? "" }];
  });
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

/**
 * The best one-to-one match of voices to people, by how many frames they share: `overlap[v][p]` counts the frames voice
 * `v` has while only person `p` talks. Returns, for each voice, its person or -1.
 */
export function bestMatch(overlap: number[][], people: number): number[] {
  if (people > MOST_PEOPLE) throw new Error(`At most ${MOST_PEOPLE} people can be matched.`);
  const voices = overlap.length;
  const size = 1 << people;
  // best[v][mask]: the most frames voices v and on can give, when the people in mask already have a voice.
  const best = Array.from({ length: voices + 1 }, () => new Float64Array(size));
  for (let v = voices - 1; v >= 0; v--) {
    const row = overlap[v] ?? [];
    const cur = best[v];
    const next = best[v + 1];
    if (!cur || !next) continue;
    for (let mask = 0; mask < size; mask++) {
      let top = next[mask] ?? 0;
      for (let p = 0; p < people; p++) {
        if (mask & (1 << p)) continue;
        const gain = (row[p] ?? 0) + (next[mask | (1 << p)] ?? 0);
        if (gain > top) top = gain;
      }
      cur[mask] = top;
    }
  }
  const result = new Array<number>(voices).fill(-1);
  let mask = 0;
  for (let v = 0; v < voices; v++) {
    const want = best[v]?.[mask] ?? 0;
    const next = best[v + 1];
    if ((next?.[mask] ?? 0) === want) continue;
    const row = overlap[v] ?? [];
    for (let p = 0; p < people; p++) {
      if (mask & (1 << p)) continue;
      if ((row[p] ?? 0) + (next?.[mask | (1 << p)] ?? 0) === want) {
        result[v] = p;
        mask |= 1 << p;
        break;
      }
    }
  }
  return result;
}

export interface Score {
  /** Shares of the scored frames, 0 to 1. Each wrong frame is in exactly one of these three. */
  merged: number;
  split: number;
  lines: number;
  /** merged + split + lines. */
  wrong: number;
  /** Share of the frames with one speaker that no turn covers. Reported apart from the wrong ones. */
  uncovered: number;
  /** Voices that were found, and people in the reference. */
  found: number;
  real: number;
  /** Frames scored: the ones with exactly one speaker that a turn covers. Used to weigh meetings together. */
  scored: number;
}

/**
 * Compares turns with the reference, frame by frame. Only frames where exactly one reference speaker talks count, and
 * a turn must cover them. Each found voice is matched to at most one real person (see bestMatch). A wrong frame counts
 * once, in the first of these that fits:
 * - merged: its real person has no voice of their own, so their words went to someone else's voice;
 * - split: its real person has a voice, and the voice it went to matches nobody, so one person is in several voices;
 * - lines: its real person has a voice, and the voice it went to is matched to someone else.
 * Turns of one voice are not expected to overlap; where they do, the later one counts.
 */
export function score(reference: Ref[], turns: Turn[]): Score {
  const people = [...new Set(reference.map((r) => r.speaker))];
  const voices = [...new Set(turns.map((t) => t.speaker))];
  const personOf = new Map(people.map((p, i) => [p, i]));
  const voiceOf = new Map(voices.map((v, i) => [v, i]));
  const end = Math.max(0, ...reference.map((r) => r.end), ...turns.map((t) => t.end));
  const frames = Math.ceil(end / FRAME) + 1;

  // Per frame: how many reference speakers talk, which one (when only one), and which found voice a turn gives it.
  const talking = new Uint8Array(frames);
  const who = new Int32Array(frames).fill(-1);
  const voice = new Int32Array(frames).fill(-1);
  for (const r of reference) {
    const p = personOf.get(r.speaker) ?? -1;
    for (let k = Math.round(r.start / FRAME); k < Math.round(r.end / FRAME); k++) {
      talking[k] = Math.min(2, (talking[k] ?? 0) + 1);
      who[k] = p;
    }
  }
  for (const t of turns) {
    const v = voiceOf.get(t.speaker) ?? -1;
    for (let k = Math.round(t.start / FRAME); k < Math.round(t.end / FRAME); k++) voice[k] = v;
  }

  // overlap[v][p]: frames voice v has while only person p talks.
  const overlap = voices.map(() => people.map(() => 0));
  let scored = 0;
  let uncovered = 0;
  for (let k = 0; k < frames; k++) {
    if (talking[k] !== 1) continue;
    const v = voice[k] ?? -1;
    if (v < 0) {
      uncovered++;
      continue;
    }
    scored++;
    const row = overlap[v];
    const p = who[k] ?? -1;
    if (row && p >= 0) row[p] = (row[p] ?? 0) + 1;
  }
  const match = bestMatch(overlap, people.length);
  const owns = new Set(match.filter((p) => p >= 0));

  let merged = 0;
  let split = 0;
  let lines = 0;
  for (let k = 0; k < frames; k++) {
    if (talking[k] !== 1) continue;
    const v = voice[k] ?? -1;
    if (v < 0) continue;
    const p = who[k] ?? -1;
    const m = match[v] ?? -1;
    if (m === p) continue;
    if (!owns.has(p)) merged++;
    else if (m < 0) split++;
    else lines++;
  }
  const share = (n: number) => (scored ? n / scored : 0);
  return {
    merged: share(merged),
    split: share(split),
    lines: share(lines),
    wrong: share(merged + split + lines),
    uncovered: (scored + uncovered) > 0 ? uncovered / (scored + uncovered) : 0,
    found: voices.length,
    real: people.length,
    scored,
  };
}
