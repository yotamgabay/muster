/**
 * Voice prints kept on this computer: matching a new voice to someone remembered, and merging voices that are one
 * person. Pure: the rows come from store.ts, and nothing here is sent anywhere.
 */
import { blend, cosine, ENOUGH } from "../../worker/voices";
import type { Transcript, VoicePrint } from "../types";

/** The voice model the prints come from (start of its fingerprint). Prints of another model are never compared. */
export const PRINT_MODEL = "53cab20ba8f2";
/** The shortest speech, in seconds, that a print is learnt or matched from. */
export const MIN_SECONDS = ENOUGH;
/** How alike a voice and a remembered person must be (cosine similarity). */
const LIKE = 0.7;
/** How much more alike the nearest person must be than the next one. */
const GAP = 0.1;

/** A remembered person: the blend of their confirmed voices. */
export interface Known {
  /** A team member's id. A guest's id is sent as its negative (store.ts learnt), so it never meets a member's. */
  memberId: number;
  print: number[];
  seconds: number;
}

/** One remembered print per person, from the confirmed voices' rows. */
export function remembered(rows: { memberId: number; print: number[]; seconds: number }[]): Known[] {
  const byPerson = new Map<number, VoicePrint[]>();
  for (const r of rows) byPerson.set(r.memberId, [...(byPerson.get(r.memberId) ?? []), r]);
  return [...byPerson].flatMap(([memberId, parts]) => {
    const one = blend(parts);
    return one ? [{ memberId, print: one.print, seconds: one.seconds }] : [];
  });
}

/** Each person's closest print, as [id, likeness], closest first. Short speech and other lengths are left out. */
function ranked(p: VoicePrint | null, known: Known[]): [number, number][] {
  if (!p || p.seconds < MIN_SECONDS) return [];
  const best = new Map<number, number>();
  for (const k of known) {
    if (k.seconds < MIN_SECONDS || k.print.length !== p.print.length) continue;
    const c = cosine(p.print, k.print);
    if (c > (best.get(k.memberId) ?? Number.NEGATIVE_INFINITY)) best.set(k.memberId, c);
  }
  return [...best].sort((a, b) => b[1] - a[1]);
}

/** The ids of the people a voice sounds most like, best first, however unlike: the lead chooses. */
export function likeliest(print: VoicePrint | null, known: Known[], n: number): number[] {
  return ranked(print, known)
    .slice(0, n)
    .map(([id]) => id);
}

/**
 * For each voice, the person it sounds like, or null. Only when the voice has enough speech, the nearest person is
 * close enough, and no other person is nearly as close. Vectors of another length never match.
 */
export function match(prints: (VoicePrint | null)[], known: Known[]): (number | null)[] {
  return prints.map((p) => {
    const [first, second] = ranked(p, known);
    if (!first || first[1] < LIKE) return null;
    return first[1] - (second?.[1] ?? 0) >= GAP ? first[0] : null;
  });
}

/**
 * Voices matched to the same person become one voice: their lines stay in order, their prints are blended, and the
 * voices are numbered again from 1. Voices with no match are never merged. Returns the matches of the voices left.
 */
export function mergeSame(
  t: Transcript,
  matches: (number | null)[],
): { transcript: Transcript; matches: (number | null)[] } {
  const groupOf: number[] = [];
  const firstOf: number[] = [];
  const keyed = new Map<string, number>();
  for (const [i] of t.voices.entries()) {
    const m = matches[i] ?? null;
    const key = m === null ? `voice ${i}` : `person ${m}`;
    let g = keyed.get(key);
    if (g === undefined) {
      g = firstOf.length;
      keyed.set(key, g);
      firstOf.push(i);
    }
    groupOf[i] = g;
  }
  const members = firstOf.map((_, g) => t.voices.flatMap((_, i) => (groupOf[i] === g ? [i] : [])));
  const prints =
    t.prints &&
    members.map((list) =>
      blend(
        list.flatMap((i) => {
          const p = t.prints?.[i];
          return p ? [p] : [];
        }),
      ),
    );
  return {
    transcript: {
      ...t,
      voices: firstOf.map((_, g) => `Speaker ${g + 1}`),
      lines: t.lines.map((l) => ({ ...l, voice: groupOf[l.voice] ?? 0 })),
      ...(prints ? { prints } : {}),
    },
    matches: firstOf.map((i) => matches[i] ?? null),
  };
}
