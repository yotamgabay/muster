/**
 * Passive listening: reads the sound of the lead's microphone (16 kHz mono, 16 bit) from stdin, finds the speech in it,
 * and writes down only the speech. Each passage of talk is reported as one JSON line; nothing is written to disk, and
 * the sound is kept in memory for at most a minute. Runs as its own process, so its memory goes back when it ends.
 *
 *   node listen.ts <models folder>
 *
 * Reports, one JSON object per line on stdout: `{passage}`, `{mb, cpu}` every 30 s, `{stage, share}` while the models
 * are fetched, or `{error}`. Exits when stdin ends, after the last passage is reported.
 */
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { getModels, joinPieces, level, liveConfig, speechStream } from "./transcribe.ts";

const RATE = 16_000;
/** Talk separated by this many seconds of quiet is a new passage. */
export const GAP = 10;
/** A passage is ended once it is this many seconds long... */
export const LIMIT = 60;
/** ...or this many characters. */
export const CHARS = 2000;
/** Sound kept in memory: enough for the longest speech the finder reports, and no more. */
const KEEP = LIMIT * RATE;
/** The recogniser needs a little silence after the last word to finish it. */
const TAIL = Math.round(0.8 * RATE);
const REPORT_EVERY = 30_000;

export type Piece = { start: number; end: number; text: string };
export type Out =
  { passage: string } | { mb: number; cpu: number } | { stage: string; share: number } | { error: string };

/**
 * Joins pieces of speech into passages. A piece that comes after a gap of GAP seconds, or that would make the passage
 * longer than LIMIT seconds or CHARS characters, starts a new one. Pure: `out` gets each finished passage.
 */
export class Passage {
  private words: string[] = [];
  private chars = 0;
  private start = 0;
  private end = 0;
  private readonly out: (text: string) => void;
  constructor(out: (text: string) => void) {
    this.out = out;
  }

  add(piece: Piece) {
    if (this.words.length) {
      const gap = piece.start - this.end >= GAP;
      const long = piece.end - this.start > LIMIT;
      const many = this.chars + piece.text.length > CHARS;
      if (gap || long || many) this.flush();
    }
    if (!this.words.length) this.start = piece.start;
    this.words.push(piece.text);
    this.chars += piece.text.length + 1;
    this.end = piece.end;
  }

  /** Ends the passage when the quiet since its last piece has lasted GAP seconds. `now` is in seconds of sound. */
  quiet(now: number) {
    if (this.words.length && now - this.end >= GAP) this.flush();
  }

  flush() {
    if (!this.words.length) return;
    const text = this.words.join(" ").slice(0, CHARS);
    this.words = [];
    this.chars = 0;
    this.out(text);
  }
}

const write = (r: Out) => new Promise<void>((sent) => process.stdout.write(`${JSON.stringify(r)}\n`, () => sent()));
const memoryMb = () => Math.round(process.memoryUsage().rss / 1048576);

/** Sound as it arrived, for the last LIMIT seconds only: a ring, so nothing is copied in bulk. */
export class Ring {
  private readonly data = new Float32Array(KEEP);
  /** Samples received so far. */
  total = 0;
  write(samples: Float32Array) {
    for (const v of samples) this.data[this.total++ % KEEP] = v;
  }
  /** Samples from `from` to `to` (sample numbers), if still kept. */
  take(from: number, to: number): Float32Array {
    const start = Math.max(from, this.total - KEEP);
    const out = new Float32Array(Math.max(0, to - start));
    for (let i = start; i < to; i++) out[i - start] = this.data[i % KEEP] ?? 0;
    return out;
  }
}

type Sherpa = typeof import("sherpa-onnx-node");

async function main([dir]: string[]) {
  if (!dir) throw new Error("Nothing to listen with.");
  const m = await getModels(dir, ["speech", "encoder", "decoder", "joiner", "tokens"]);
  const sherpa: Sherpa = createRequire(import.meta.url)("sherpa-onnx-node");
  const speech = speechStream(sherpa, m, 20);
  const recognizer = new sherpa.OnlineRecognizer(liveConfig(m));
  const ring = new Ring();
  // The models are loaded: the page can show the memory now, not only after the first half minute.
  void write({ mb: memoryMb(), cpu: 0 });
  // The last passage written: the worker waits for it before it exits, or it is cut off.
  let last: Promise<void> = Promise.resolve();
  const passage = new Passage((text) => {
    last = write({ passage: text });
  });

  // The speech finder takes whole chunks of 512 samples; the rest waits for the next bytes.
  let pending = new Float32Array(0);
  let carry: Uint8Array = new Uint8Array(0);

  /** One speech segment, written down alone. Only speech is ever decoded. */
  const decode = (seg: { start: number; end: number }) => {
    const part = level(ring.take(Math.round(seg.start * RATE), Math.round(seg.end * RATE)));
    const padded = new Float32Array(part.length + TAIL);
    padded.set(part);
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples: padded, sampleRate: RATE });
    stream.inputFinished();
    while (recognizer.isReady(stream)) recognizer.decode(stream);
    const r = recognizer.getResult(stream);
    const text = joinPieces(r.tokens, r.timestamps)
      .map((w) => w.text)
      .join(" ")
      .trim();
    if (text) passage.add({ start: seg.start, end: seg.end, text });
  };

  const hear = (samples: Float32Array) => {
    ring.write(samples);
    const joined = new Float32Array(pending.length + samples.length);
    joined.set(pending);
    joined.set(samples, pending.length);
    const whole = joined.length - (joined.length % 512);
    pending = joined.slice(whole);
    for (const seg of speech.feed(joined.subarray(0, whole))) decode(seg);
    passage.quiet(ring.total / RATE);
  };

  // Memory and processor use, so the lead can see what listening costs.
  let lastCpu = process.cpuUsage();
  let lastWall = Date.now();
  const cores = availableParallelism();
  const timer = setInterval(() => {
    const used = process.cpuUsage(lastCpu);
    const wall = Math.max(1, Date.now() - lastWall);
    const cpu = Math.round(((used.user + used.system) / 1000 / wall / cores) * 1000) / 10;
    lastCpu = process.cpuUsage();
    lastWall = Date.now();
    void write({ mb: memoryMb(), cpu });
  }, REPORT_EVERY);

  for await (const chunk of process.stdin) {
    const bytes = new Uint8Array(carry.length + chunk.length);
    bytes.set(carry);
    bytes.set(chunk, carry.length);
    // An odd byte waits for the next chunk: each sample is 16 bit.
    const even = bytes.length - (bytes.length % 2);
    carry = bytes.slice(even);
    const pcm = new Int16Array(even / 2);
    new Uint8Array(pcm.buffer).set(bytes.subarray(0, even));
    const samples = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) samples[i] = (pcm[i] ?? 0) / 32768;
    hear(samples);
  }
  clearInterval(timer);
  for (const seg of speech.flush()) decode(seg);
  passage.flush();
  await last;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  // Troop was closed or the lead forgot: nobody is left to read the reports.
  process.stdout.on("error", () => process.exit(1));
  main(process.argv.slice(2)).then(
    () => process.exit(0),
    (e: unknown) => {
      void write({ error: e instanceof Error ? e.message : "The listening engine stopped unexpectedly." }).then(() =>
        process.exit(1),
      );
    },
  );
}
