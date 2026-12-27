/** Talking to Shlomi: the limits and the reasons it cannot listen. Client-safe: the button and the route both use them. */

const RATE = 16_000;
/** A talk is cut off here; the speech model is not asked for more. */
export const MAX_SECONDS = 30;
/** 0.3 s of 16 bit sound: the shortest talk worth sending. */
export const MIN_BYTES = 9_600;
/** Just over MAX_SECONDS of 16 bit sound. Bigger bodies are refused. */
export const MAX_BYTES = 1_000_000;

export const RECORDING = "You can't talk to Shlomi while a meeting is being recorded.";
export const TRANSCRIBING = "You can't talk to Shlomi while a meeting is being transcribed. Try when it is done.";

/** The pieces of one talk, end to end, cut at MAX_SECONDS. */
export function join(pieces: Int16Array[]): Int16Array<ArrayBuffer> {
  const out = new Int16Array(
    Math.min(
      MAX_SECONDS * RATE,
      pieces.reduce((n, p) => n + p.length, 0),
    ),
  );
  let at = 0;
  for (const piece of pieces) {
    if (at >= out.length) break;
    const part = piece.subarray(0, out.length - at);
    out.set(part, at);
    at += part.length;
  }
  return out;
}
