/**
 * Turns a recording into a transcript with names for each voice, on this computer.
 * Runs as its own process: speech models need up to two gigabytes, and it goes back the moment this ends.
 *
 *   node transcribe.ts <recording.pcm> <models folder> <people, 0 = find out> <threads> <words: fast or accurate>
 *
 * The recording is 16 kHz mono, 16 bit. Reports one JSON object per line on stdout; see Report.
 */
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { open, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import type { VoicePrint, WordsModel } from "../lib/types.ts";
import { cluster, type Local, smooth, type Turn, tell, windows } from "./voices.ts";

const RATE = 16_000;
const HOST = "https://huggingface.co";

/** Fixed versions with their fingerprints, so what runs is exactly what was tested. */
const FILES = {
  encoder: [
    "ivrit-ai/zipformer2-66m-streaming-he/resolve/ee769a2a13b887f91572eec349458bfb0fe79e7a/sherpa-onnx/encoder.int8.onnx",
    "6c6febcb74a09435315a1d872a6539f6e7fc2c333533f14c74edc0e85c49ffcd",
    70_478_964,
  ],
  decoder: [
    "ivrit-ai/zipformer2-66m-streaming-he/resolve/ee769a2a13b887f91572eec349458bfb0fe79e7a/sherpa-onnx/decoder.int8.onnx",
    "feb03e7c8aa761593a9284a6fa1e91259be3702de75f630062256c1a59c5a906",
    1_049_105,
  ],
  joiner: [
    "ivrit-ai/zipformer2-66m-streaming-he/resolve/ee769a2a13b887f91572eec349458bfb0fe79e7a/sherpa-onnx/joiner.int8.onnx",
    "1d2c6d8e6dabc5eb52de52e95718e9bdfbffbfe7ead3808fb5ffd74e83bd9cae",
    771_805,
  ],
  tokens: [
    "ivrit-ai/zipformer2-66m-streaming-he/resolve/ee769a2a13b887f91572eec349458bfb0fe79e7a/sherpa-onnx/tokens.txt",
    "e4ebb5e72a6aeef47437a55fa2308ebbedb7c51c557de7a89bf965c23ea9af4a",
    17_086,
  ],
  speech: [
    "csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc/silero_vad.onnx",
    "a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28",
    1_807_522,
  ],
  voices: [
    "csukuangfj/speaker-embedding-models/resolve/7829dca2f727a909e19d85983779c16db91a8f98/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
    "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b",
    28_281_165,
  ],
  wordsEncoder: [
    "Ibrerhim/sherpa-ivrit-whisper/resolve/9fc3559a8040b2a4937132753f0ddeb9469e2e80/ivrit-encoder.int8.onnx",
    "41b70537363ee9bcbc7d547c3961b30eb4428a91afeda822d0d74773830def76",
    674_622_347,
  ],
  wordsDecoder: [
    "Ibrerhim/sherpa-ivrit-whisper/resolve/9fc3559a8040b2a4937132753f0ddeb9469e2e80/ivrit-decoder.int8.onnx",
    "c7c1a36d901a148e2578a4dc53514437c1cf37e94f04544ae383d7629afc5217",
    361_070_805,
  ],
  wordsTokens: [
    "Ibrerhim/sherpa-ivrit-whisper/resolve/9fc3559a8040b2a4937132753f0ddeb9469e2e80/ivrit-tokens.txt",
    "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126",
    816_730,
  ],
  fastEncoder: [
    "https://github.com/yotamgabay/muster/releases/download/models-he-1/encoder.onnx",
    "bd57c17cc97c80a281a842b8e805379e81bfcfa4019cb8fd9f5d5380ecaa978e",
    655_515_393,
  ],
  fastDecoder: [
    "https://github.com/yotamgabay/muster/releases/download/models-he-1/decoder.onnx",
    "8f1b19e225299ccb557182e8f2bfd7e28b6522ea00bfdfe8ba694d0dd9efbad3",
    7_257_753,
  ],
  fastJoiner: [
    "https://github.com/yotamgabay/muster/releases/download/models-he-1/joiner.onnx",
    "5f6e2556b3d57aecc6ec17bd428b0b0464cd3db19af2ea912f63a9a422d50f6b",
    1_739_080,
  ],
  fastTokens: [
    "https://github.com/yotamgabay/muster/releases/download/models-he-1/tokens.txt",
    "1329afd679db2a4da56fbc69aa370c1530c94a53ebe7e3b9d3c879185d0afd34",
    11_924,
  ],
} as const satisfies Record<string, readonly [path: string, sha256: string, bytes: number]>;

export { FILES };

type Models = Record<keyof typeof FILES, string>;
/** The words of the meeting transcript: Fast (Parakeet) or Most accurate (Whisper, about 1 GB). Each choice has its own files. */
const WORDS: Record<WordsModel, (keyof Models)[]> = {
  fast: ["fastEncoder", "fastDecoder", "fastJoiner", "fastTokens"],
  accurate: ["wordsEncoder", "wordsDecoder", "wordsTokens"],
};
/** The encoder of the fast model lacks one metadata entry that sherpa-onnx needs; see getModels. */
const FAST_FIX = Buffer.from("72130a0375726c120c706172616b6565742d746474", "hex");
const ALL = Object.keys(FILES) as (keyof Models)[];
const LIGHT = ALL.filter((n) => !WORDS.fast.includes(n) && !WORDS.accurate.includes(n));

export interface Word {
  at: number;
  text: string;
}
export interface Spoken {
  speaker: number;
  start: number;
  end: number;
  text: string;
}
export type Report =
  | { stage: "models" | "words" | "voices"; share: number }
  /**
   * The last words said, while a meeting is being recorded. `now` is the utterance still being said; `done` is one
   * that has just ended, with the second its first words were heard.
   */
  | { words: string[]; now: string; done?: { at: number; text: string } }
  /** What was said into Ask Shlomi's button. */
  | { said: string }
  /** `prints`: what each speaker sounds like, by speaker number; absent when there is nobody to tell apart. */
  | { segments: Spoken[]; seconds: number; prints?: (VoicePrint | null)[] }
  /** The words before the names: shown while the names are worked out. */
  | { draft: { at: number; text: string }[] }
  | { error: string };

class Told extends Error {}
/** Resolves once it is written: leaving earlier would cut a long transcript off. */
export const report = (r: Report) =>
  new Promise<void>((sent) => process.stdout.write(`${JSON.stringify(r)}\n`, () => sent()));

/* Models: fetched once; each words choice only when it is picked */

async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest("hex");
}
async function download(url: string, file: string, onBytes: (n: number) => void) {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok || !res.body)
    throw new Told(
      `Could not download the speech model from ${new URL(url).hostname}. Check that your network allows it.`,
    );
  const out = await open(file, "w", 0o600);
  try {
    for await (const part of res.body) {
      await out.write(part);
      onBytes(part.length);
    }
  } catch {
    throw new Told("The download of the speech model broke off. Try again.");
  } finally {
    await out.close();
  }
}
/** Removes the part files of downloads that were stopped: their process is gone, so nothing will finish them. */
export function clearParts(dir: string) {
  for (const file of readdirSync(dir)) {
    const pid = /\.(\d+)\.part$/.exec(file)?.[1];
    if (!pid) continue;
    try {
      process.kill(Number(pid), 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ESRCH") rmSync(join(dir, file), { force: true });
    }
  }
}
/** Where a model file is kept. The fingerprint is part of the name, so a finished file never needs checking again and an update gets its own. */
export const modelPath = (dir: string, n: keyof Models) => join(dir, `${n}-${FILES[n][1].slice(0, 12)}`);

export async function getModels(dir: string, names: (keyof Models)[] = ALL): Promise<Models> {
  mkdirSync(dir, { recursive: true });
  clearParts(dir);
  const path = (n: keyof Models) => modelPath(dir, n);
  const missing = names.filter((n) => !existsSync(path(n)));
  const total = missing.reduce((sum, n) => sum + FILES[n][2], 0);
  let bytes = 0;
  let shown = 0;
  for (const n of missing) {
    const part = `${path(n)}.${process.pid}.part`;
    try {
      const url = FILES[n][0].startsWith("https://") ? FILES[n][0] : `${HOST}/${FILES[n][0]}`;
      await download(url, part, (k) => {
        bytes += k;
        if (bytes - shown < total / 50) return;
        shown = bytes;
        report({ stage: "models", share: bytes / total });
      });
      if ((await sha256(part)) !== FILES[n][1])
        throw new Told("The downloaded speech model is damaged or was changed on the way. Try again.");
      // Added after the check, so the fingerprint is still that of the published file. Nothing checks the size later,
      // and the name comes from the fingerprint, so the longer file is kept and never downloaded again.
      if (n === "fastEncoder") appendFileSync(part, FAST_FIX);
      renameSync(part, path(n));
    } finally {
      await rm(part, { force: true });
    }
  }
  return Object.fromEntries(ALL.map((n) => [n, path(n)])) as Models;
}

/* Audio */

const BLOCK = 300;
/** Words are written as the meeting goes on, so they come in short blocks: at Stop only seconds are left to do. */
const WORDS_BLOCK = 30;
/** How far back from a block's end to look for a quiet moment, so no word is cut in two. */
const LOOK = 10;

/** Where the quietest third of a second starts. */
export function quietest(samples: Float32Array): number {
  const width = Math.min(samples.length, RATE / 3);
  let best = 0;
  let least = Number.POSITIVE_INFINITY;
  for (let at = 0; at + width <= samples.length; at += RATE / 10) {
    let energy = 0;
    for (let i = at; i < at + width; i++) energy += (samples[i] ?? 0) ** 2;
    if (energy < least) [best, least] = [at, energy];
  }
  return best;
}

/** Turns a quiet recording up, in place. A far or weak microphone costs many words otherwise. */
export function level(samples: Float32Array): Float32Array {
  const some = new Float32Array(Math.ceil(samples.length / 16));
  for (let i = 0; i < some.length; i++) some[i] = Math.abs(samples[i * 16] ?? 0);
  // Nearly the loudest: one cough or slammed door should not decide the volume.
  const loud = some.sort()[Math.floor(some.length * 0.99)] ?? 0;
  const gain = Math.min(40, 0.2 / loud);
  if (!(gain > 1)) return samples;
  for (let i = 0; i < samples.length; i++) samples[i] = Math.max(-1, Math.min(1, (samples[i] ?? 0) * gain));
  return samples;
}

function read(fd: number, from: number, to: number): Float32Array {
  const buffer = new Int16Array(to - from);
  const n = readSync(fd, buffer, 0, buffer.byteLength, from * 2) >> 1;
  // Filled by hand: Float32Array.from with a function takes several times the memory while it works.
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = (buffer[i] ?? 0) / 32768;
  return samples;
}

/** How long a recording may stand still before nobody is waiting for it any more. */
const IDLE = 30 * 60_000;
/** Written next to a recording once it is complete. Holds how many people talked. */
export const doneFile = (file: string) => `${file}.done`;
/** Written next to a recording while the page is hidden or on battery: the live captions wait, the transcript does not. */
export const quietFile = (file: string) => `${file}.quiet`;

const samplesIn = (file: string) => (statSync(file, { throwIfNoEntry: false })?.size ?? 0) >> 1;
const blockCountOf = (size: number) => Math.max(1, Math.ceil(size / RATE / BLOCK));
const blockCount = (file: string) => blockCountOf(samplesIn(file));
/** A recording that is still going on is complete once it says so. */
const complete = (file: string, live: boolean) => !live || existsSync(doneFile(file));

/** Called every moment while a meeting goes on, between and during blocks. */
type Tick = () => Promise<unknown>;

/**
 * Where block `n` begins: a quiet moment in the last `LOOK` seconds before it, so no word is cut in two. Block 0 begins
 * at the start, and the last block ends at `size`. Only the sound before the block's own end is read.
 */
function edgeAt(fd: number, n: number, count: number, size: number): number {
  if (n <= 0) return 0;
  if (n >= count) return size;
  const look = (n * BLOCK - LOOK) * RATE;
  return look + quietest(read(fd, look, n * BLOCK * RATE));
}

/** How often the live captions are brought up to date while a meeting goes on. */
const CAPTION_EVERY = 2000;

/** Waits until `enough`, or until the recording is complete. */
async function arrival(file: string, live: boolean, enough: number, tick?: Tick) {
  let size = samplesIn(file);
  let grown = Date.now();
  while (!complete(file, live) && size <= enough) {
    await tick?.();
    await setTimeout(CAPTION_EVERY);
    const now = samplesIn(file);
    if (now !== size) grown = Date.now();
    else if (Date.now() - grown > IDLE) throw new Told("The recording stood still for too long.");
    size = now;
  }
}

/**
 * Every `step`-th block of the recording, starting with `first`. `at` is its place in seconds. With `live`, blocks
 * are given as the meeting fills them, and end the same way as if the whole recording had been there.
 */
export async function* blocks(file: string, first: number, step: number, live = false, tick?: Tick, length = BLOCK) {
  if (length < BLOCK) {
    yield* shortBlocks(file, first, step, live, tick, length);
    return;
  }
  for (let i = first; ; i += step) {
    // More than the block, so that it is known not to be the last one.
    await arrival(file, live, (i + 1) * BLOCK * RATE, tick);
    const size = samplesIn(file);
    const count = blockCount(file);
    if (i >= count || !size) return;
    const fd = openSync(file, "r");
    let samples: Float32Array;
    let from: number;
    try {
      const edge = (n: number) => edgeAt(fd, n, count, size);
      from = edge(i);
      samples = read(fd, from, edge(i + 1));
    } finally {
      closeSync(fd);
    }
    yield { index: i, samples, at: from / RATE };
  }
}

/**
 * Short blocks, for the words: each block starts where the one before it ends, and its end is a quiet moment found in
 * the last `LOOK` seconds before `length` seconds from its start. So no block is longer than `length`, and the cuts
 * depend only on the sound: a meeting still going on gets the same blocks as the finished recording.
 */
async function* shortBlocks(
  file: string,
  first: number,
  step: number,
  live: boolean,
  tick: Tick | undefined,
  length: number,
) {
  let from = 0;
  for (let i = 0; ; i++) {
    // Waits until the end of this block is known: more than `length` seconds of sound, or the recording is complete.
    await arrival(file, live, from + length * RATE, tick);
    const size = samplesIn(file);
    if (size <= from) return;
    const mine = i >= first && (i - first) % step === 0;
    const fd = openSync(file, "r");
    let end: number;
    let samples: Float32Array = new Float32Array(0);
    try {
      const reached = size > from + length * RATE;
      if (reached) {
        const look = from + (length - LOOK) * RATE;
        // Cut in the middle of the quietest third of a second, so the cut lands well inside a pause.
        end = look + quietest(read(fd, look, from + length * RATE)) + Math.round(RATE / 6);
      } else end = size;
      if (mine) samples = read(fd, from, end);
    } finally {
      closeSync(fd);
    }
    if (mine) yield { index: i, samples, at: from / RATE };
    from = end;
  }
}

/* Words */

/** Sentence pieces to words. A piece that starts with a space starts a word. */
export function joinPieces(tokens: string[], times: number[]): Word[] {
  const words: Word[] = [];
  for (const [i, t] of tokens.entries()) {
    const last = words.at(-1);
    if (!last || /^[\s▁]/.test(t)) words.push({ at: times[i] ?? last?.at ?? 0, text: t.replace(/^[\s▁]+/, "") });
    else last.text += t;
  }
  return words.filter((w) => w.text);
}

type Sherpa = typeof import("sherpa-onnx-node");

/** How many of the last words are shown. */
export const SHOWN = 14;

/**
 * Follows the end of a growing recording a second at a time, for showing on screen only. It uses its own stream of the
 * same model, so it costs no memory, and it has no say in the transcript.
 */
export function captions(recognizer: InstanceType<Sherpa["OnlineRecognizer"]>, file: string) {
  const stream = recognizer.createStream();
  const said: string[] = [];
  let heard = 0;
  let shown = "";
  /** Where the utterance being said began, in seconds; null while nothing is. */
  let began: number | null = null;
  return async () => {
    // Hidden or on battery: nothing is decoded, and no words are reported.
    if (existsSync(quietFile(file))) return "quiet";
    const size = samplesIn(file);
    // Never far behind: after a wait, only the last few seconds are worth showing.
    heard = Math.max(heard, size - 10 * RATE);
    // Not less than a second and a half of new sound: a 2 s send of 7 worklet blocks still counts.
    if (size - heard < 1.5 * RATE) return;
    const fd = openSync(file, "r");
    let samples: Float32Array;
    try {
      // Loudness is judged over ten seconds, so that a silence is not turned up into noise.
      samples = level(read(fd, Math.max(0, size - 10 * RATE), size)).subarray(heard - size);
    } finally {
      closeSync(fd);
    }
    const from = heard / RATE;
    heard = size;
    stream.acceptWaveform({ samples, sampleRate: RATE });
    while (recognizer.isReady(stream)) recognizer.decode(stream);
    const r = recognizer.getResult(stream);
    const now = joinPieces(r.tokens, r.timestamps).map((w) => w.text);
    const words = [...said, ...now].slice(-SHOWN);
    if (now.length) began ??= from;
    let unfinished = now.join(" ");
    let done: { at: number; text: string } | undefined;
    if (recognizer.isEndpoint(stream)) {
      if (unfinished) done = { at: began ?? from, text: unfinished };
      unfinished = "";
      began = null;
      said.push(...now);
      said.splice(0, said.length - SHOWN);
      recognizer.reset(stream);
    }
    const key = JSON.stringify([words, unfinished]);
    if (!done && (key === shown || (!shown && !words.length))) return;
    shown = key;
    await send({ words, now: unfinished, ...(done ? { done } : {}) });
  };
}

/** Whisper needs no more than this, or it stops in the middle of a sentence. Both words models get the same pieces. */
const LONGEST = 10;

/** Cuts speech longer than `longest` seconds at a pause, where one is: the finder's limit is only soft. */
export function shorten(samples: Float32Array, speech: { start: number; end: number }[], longest = LONGEST) {
  const out: { start: number; end: number }[] = [];
  for (const seg of speech) {
    let { start } = seg;
    const { end } = seg;
    while (end - start > longest) {
      // Cut in the middle of the quietest third of a second, looking between seconds 6 and 10 of the piece.
      const from = start + longest * 0.6;
      const window = samples.subarray(Math.round(from * RATE), Math.round((start + longest) * RATE));
      const cut = from + (quietest(window) + RATE / 6) / RATE;
      out.push({ start, end: cut });
      start = cut;
    }
    out.push({ start, end });
  }
  return out;
}

/** Whisper gives no timing, so the words of a piece are spread evenly over its time. */
export function spread(text: string, start: number, end: number): Word[] {
  const parts = text.split(/\s+/).filter(Boolean);
  return parts.map((t, i) => ({ at: start + (i * (end - start)) / parts.length, text: t }));
}

/** One piece of speech to text. Without the token rate Hebrew is cut off after a few words. */
export async function decodeWords(
  recognizer: Pick<InstanceType<Sherpa["OfflineRecognizer"]>, "createStream" | "decodeAsync">,
  samples: Float32Array,
): Promise<string> {
  const stream = recognizer.createStream();
  stream.setOption("max_tokens_per_second", "25");
  stream.acceptWaveform({ samples, sampleRate: RATE });
  return (await recognizer.decodeAsync(stream)).text;
}

/**
 * One piece of speech to words with the fast model. It gives a time for each piece, so the words keep their own times
 * and `from` is where the piece starts in the recording. No token rate here: it would cut the Hebrew off.
 */
export async function decodeFast(
  recognizer: Pick<InstanceType<Sherpa["OfflineRecognizer"]>, "createStream" | "decodeAsync">,
  samples: Float32Array,
  from: number,
): Promise<Word[]> {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate: RATE });
  const r = await recognizer.decodeAsync(stream);
  return joinPieces(
    r.tokens,
    r.timestamps.map((t) => from + t),
  );
}

/**
 * What was said into Ask Shlomi's button: the same models and pieces as a meeting, as one line. Nothing is written down;
 * the sound lives in memory only, as long as this takes.
 */
export async function sayWords(
  recognizer: Pick<InstanceType<Sherpa["OfflineRecognizer"]>, "createStream" | "decodeAsync">,
  speechIn: (samples: Float32Array) => { start: number; end: number }[],
  samples: Float32Array,
  choice: WordsModel,
): Promise<string> {
  const loud = level(samples);
  const said: string[] = [];
  for (const seg of shorten(loud, speechIn(loud))) {
    const part = loud.subarray(Math.round(seg.start * RATE), Math.round(seg.end * RATE));
    if (choice === "fast") said.push(...(await decodeFast(recognizer, part, seg.start)).map((w) => w.text));
    else said.push(await decodeWords(recognizer, part));
  }
  return said
    .map((t) => t.trim())
    .filter(Boolean)
    .join(" ");
}

/** Waits for `work`, calling `tick` every CAPTION_EVERY ms meanwhile, so captions keep moving. */
export async function during<T>(work: Promise<T>, tick?: Tick): Promise<T> {
  if (!tick) return work;
  // Settles whether the work succeeds or fails; the failure itself comes out of `return work` below.
  const settled = work.catch(() => undefined);
  let finished = false;
  void settled.then(() => {
    finished = true;
  });
  while (!finished) {
    await tick();
    await Promise.race([settled, setTimeout(CAPTION_EVERY)]);
  }
  return work;
}

/** The streaming recogniser: follows the words as they come, for the live captions and for listening. */
export function liveConfig(m: Partial<Models>) {
  return {
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: m.encoder, decoder: m.decoder, joiner: m.joiner },
      tokens: m.tokens,
      modelType: "zipformer2",
      // A second thread adds next to nothing here, while a second process nearly doubles the pace.
      numThreads: 1,
      provider: "cpu",
    },
    decodingMethod: "greedy_search",
    enableEndpoint: true,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: 1,
    rule3MinUtteranceLength: 60,
  };
}

export function wordsConfig(m: Partial<Models>, live: boolean, model: WordsModel) {
  // While the meeting goes on, the laptop is also recording and doing other work.
  const numThreads = live ? 2 : 4;
  if (model === "fast")
    return {
      featConfig: { sampleRate: RATE, featureDim: 128 },
      modelConfig: {
        transducer: { encoder: m.fastEncoder, decoder: m.fastDecoder, joiner: m.fastJoiner },
        tokens: m.fastTokens,
        modelType: "nemo_transducer",
        numThreads,
        provider: "cpu",
      },
    };
  return {
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      whisper: { encoder: m.wordsEncoder, decoder: m.wordsDecoder, language: "he", task: "transcribe" },
      tokens: m.wordsTokens,
      numThreads,
      provider: "cpu",
    },
  };
}

/** Writes down the words of every `step`-th block, starting at `first`. */
async function hear(
  sherpa: Sherpa,
  m: Models,
  file: string,
  first: number,
  step: number,
  live: boolean,
  choice: WordsModel,
) {
  // While the meeting goes on, the live words are shown from the start, and the transcript waits for its model.
  const tick = live ? captions(new sherpa.OnlineRecognizer(liveConfig(m)), file) : undefined;
  while (WORDS[choice].some((n) => !existsSync(m[n]))) {
    await tick?.();
    await setTimeout(CAPTION_EVERY);
  }
  const recognizer = new sherpa.OfflineRecognizer(wordsConfig(m, live, choice));
  // One finder for all blocks, as for the voices.
  const speechIn = speechFinder(sherpa, m, LONGEST);
  await writeDown(file, first, step, live, choice, recognizer, speechIn, tick, send);
}

/**
 * Writes down the words of every `step`-th block of `WORDS_BLOCK` seconds, starting at `first`. Works the same live
 * and afterwards: each block is levelled with the sound before its own end only.
 */
export async function writeDown(
  file: string,
  first: number,
  step: number,
  live: boolean,
  choice: WordsModel,
  recognizer: Pick<InstanceType<Sherpa["OfflineRecognizer"]>, "createStream" | "decodeAsync">,
  speechIn: (samples: Float32Array) => { start: number; end: number }[],
  tick: Tick | undefined,
  note: (n: Note<Word>) => Promise<unknown>,
) {
  for await (const block of blocks(file, first, step, live, tick, WORDS_BLOCK)) {
    const words: Word[] = [];
    // Only for the words: turned up, the voices of one of the test meetings could no longer be told apart.
    // Judged over up to 5 minutes ending where the block ends, so a quiet half minute is not turned up into noise.
    const end = Math.round(block.at * RATE) + block.samples.length;
    const fd = openSync(file, "r");
    let window: Float32Array;
    try {
      window = read(fd, Math.max(0, end - BLOCK * RATE), end);
    } finally {
      closeSync(fd);
    }
    const loud = level(window).subarray(window.length - block.samples.length);
    let done = 0;
    for (const seg of shorten(loud, speechIn(loud))) {
      const part = loud.subarray(Math.round(seg.start * RATE), Math.round(seg.end * RATE));
      const at = block.at + seg.start;
      words.push(
        ...(choice === "fast"
          ? await during(decodeFast(recognizer, part, at), tick)
          : spread(await during(decodeWords(recognizer, part), tick), at, block.at + seg.end)),
      );
      await note({ heard: seg.end - done });
      done = seg.end;
      await tick?.();
    }
    // Silence after the last piece counts as heard too.
    await note({ heard: loud.length / RATE - done });
    await note({ block: block.index, found: words });
  }
}

/* Voices */

/** The voice on at that moment, or the nearest one close by. */
export function whoAt(turns: Turn[], at: number, near = 1.5): number {
  let best = -1;
  let distance = near;
  for (const t of turns) {
    const d = at < t.start ? t.start - at : at > t.end ? at - t.end : 0;
    if (d < distance) [best, distance] = [t.speaker, d];
    if (d === 0) return t.speaker;
    if (t.start - at > near) break;
  }
  return best;
}
const PARAGRAPH = 500;
/** Runs of words by one voice. A run also ends at a pause or when it gets long, so every piece of text has a useful time. */
export function weave(words: Word[], turns: Turn[], pause = 1.5): Spoken[] {
  const sorted = smooth(turns);
  const out: Spoken[] = [];
  for (const w of words) {
    const last = out.at(-1);
    // A piece starts a little after the sound does.
    const speaker = whoAt(sorted, w.at + 0.1);
    const same =
      last && (speaker < 0 || speaker === last.speaker) && w.at - last.end < pause && last.text.length < PARAGRAPH;
    if (same) {
      last.text += ` ${w.text}`;
      last.end = w.at + 0.3;
    } else
      out.push({ speaker: speaker < 0 ? (last?.speaker ?? 0) : speaker, start: w.at, end: w.at + 0.3, text: w.text });
  }
  return out;
}

type Seg = { start: number; end: number };
/** Speech found as it comes: times are seconds since the last reset. */
export interface Speech {
  reset(): void;
  /** Whole 512-sample chunks only; returns the segments that are finished by now. */
  feed(samples: Float32Array): Seg[];
  /** The speech still open at the end, once the sound is all in. */
  flush(): Seg[];
}

/** One finder of speech, fed piece by piece: a new one each time would keep the old ones in memory. */
export function speechStream(sherpa: Sherpa, m: Models, longest = 20): Speech {
  const vad = new sherpa.Vad(
    {
      sileroVad: {
        model: m.speech,
        threshold: 0.4,
        minSilenceDuration: 0.25,
        minSpeechDuration: 0.2,
        maxSpeechDuration: longest,
        windowSize: 512,
      },
      sampleRate: RATE,
      numThreads: 1,
    },
    BLOCK + 60,
  );
  const take = () => {
    const found: Seg[] = [];
    while (!vad.isEmpty()) {
      const s = vad.front(false);
      found.push({ start: s.start / RATE, end: (s.start + s.samples.length) / RATE });
      vad.pop();
    }
    return found;
  };
  return {
    reset: () => vad.reset(),
    feed(samples) {
      const found: Seg[] = [];
      for (let i = 0; i + 512 <= samples.length; i += 512) {
        vad.acceptWaveform(samples.subarray(i, i + 512));
        found.push(...take());
      }
      return found;
    },
    flush() {
      vad.flush();
      return take();
    },
  };
}

/** The speech of one piece of sound, all at once. */
export function speechFinder(sherpa: Sherpa, m: Models, longest = 20) {
  const speech = speechStream(sherpa, m, longest);
  return (samples: Float32Array) => {
    speech.reset();
    return [...speech.feed(samples), ...speech.flush()];
  };
}

type Extractor = Pick<InstanceType<Sherpa["SpeakerEmbeddingExtractor"]>, "createStream" | "isReady" | "compute">;

/** The print of one window of speech, or null when the extractor has too little to go on. */
function printOf(extractor: Extractor, samples: Float32Array): number[] | null {
  const stream = extractor.createStream();
  stream.acceptWaveform({ samples, sampleRate: RATE });
  stream.inputFinished();
  if (!extractor.isReady(stream)) return null;
  return [...extractor.compute(stream, false)];
}

/** A print of each window of the speech in `samples`, with times counted from `at`. */
export function hearPrints(
  extractor: Extractor,
  speechIn: (samples: Float32Array) => { start: number; end: number }[],
  samples: Float32Array,
  at: number,
) {
  return windows(speechIn(samples)).flatMap((w) => {
    const print = printOf(extractor, samples.subarray(w.start * RATE, w.end * RATE));
    return print ? [{ from: w.from + at, to: w.to + at, print }] : [];
  });
}

/**
 * Tells apart the voices of every `step`-th block, starting at `first`, as the sound comes in. Each block's speech is
 * found and printed while the meeting goes on, so only the last piece is left at Stop. The block is the same as
 * `blocks()` gives it, so the voices are the same as afterwards.
 */
export async function hearVoices(
  file: string,
  first: number,
  step: number,
  live: boolean,
  extractor: Extractor,
  speech: Speech,
  note: (n: Note<Local>) => Promise<unknown>,
) {
  const tick: Tick = async () => {};
  for (let i = first; ; i += step) {
    await arrival(file, live, i * BLOCK * RATE, tick);
    const size = samplesIn(file);
    const count = blockCount(file);
    if (i >= count || !size) return;
    const fd = openSync(file, "r");
    try {
      const from = edgeAt(fd, i, count, size);
      const prints: { from: number; to: number; print: number[] }[] = [];
      // Each found segment is printed at once, from its own windows; times are counted from the start of the block.
      const take = (found: Seg[]) => {
        for (const seg of found)
          for (const w of windows([seg])) {
            const samples = read(fd, from + Math.trunc(w.start * RATE), from + Math.trunc(w.end * RATE));
            const print = printOf(extractor, samples);
            if (print) prints.push({ from: w.from + from / RATE, to: w.to + from / RATE, print });
          }
      };
      // At most 30 s is read and fed at a time, so memory stays flat. Only whole 512-sample chunks, from `from` on.
      let fed = from;
      const feed = (limit: number) => {
        const stop = fed + Math.floor(Math.min(limit - fed, 30 * RATE) / 512) * 512;
        if (stop <= fed) return false;
        take(speech.feed(read(fd, fed, stop)));
        fed = stop;
        return true;
      };
      speech.reset();
      for (;;) {
        // Read before the size: once the recording is complete, the size is the last one.
        const done = complete(file, live);
        const now = samplesIn(file);
        if (done || now > (i + 1) * BLOCK * RATE) break;
        // Up to here the block is the same however its end turns out.
        const safe = Math.min(now, ((i + 1) * BLOCK - LOOK) * RATE);
        if (!feed(safe)) await arrival(file, live, now, tick);
      }
      // The end of the block is known now: the rest of it, and the speech still open.
      const last = samplesIn(file);
      const to = edgeAt(fd, i + 1, blockCountOf(last), last);
      while (feed(to));
      take(speech.flush());
      await note({ block: i, found: cluster(prints) });
    } finally {
      closeSync(fd);
    }
  }
}

/** Tells apart the voices of every `step`-th block, starting at `first`. */
async function listen(sherpa: Sherpa, m: Models, file: string, first: number, step: number, live: boolean) {
  const extractor = new sherpa.SpeakerEmbeddingExtractor({ model: m.voices, numThreads: 1 });
  await hearVoices(file, first, step, live, extractor, speechStream(sherpa, m), send);
}

/* Helpers: the models use one core each, so the blocks are shared out over a few processes. */

type Caption = Extract<Report, { words: string[] }>;
type Note<T> = { heard: number } | Caption | { block: number; found: T[] };
const send = <T>(note: Note<T>) => new Promise((sent) => process.send?.(note, sent));

const JOBS = { words: hear, voices: listen };
/** Each takes a few hundred MB, on a laptop that has other things to do. The words one needs about 1.9 GB with Most accurate. */
const HELPERS = { words: 1, voices: 2 };

async function shared<T>(
  job: keyof typeof JOBS,
  file: string,
  dir: string,
  threads: number,
  live: boolean,
  choice: WordsModel,
  onNote: (note: Note<T>) => void,
): Promise<T[]> {
  // One each while the meeting goes on: there is time, and the laptop is busy recording.
  const step = live ? 1 : Math.min(threads, HELPERS[job], blockCount(file));
  const found: T[][] = [];
  const helpers = Array.from({ length: step }, (_, first) =>
    fork(import.meta.filename, [`--${job}`, file, dir, String(first), String(step), live ? "live" : "", choice], {
      stdio: "ignore",
    }),
  );
  const finished = helpers.map(
    (h) =>
      new Promise<void>((ok, fail) => {
        h.on("message", (note: Note<T>) => {
          // Filed by block: helpers answer in any order, and the result should not depend on it.
          if ("found" in note) found[note.block] = note.found;
          onNote(note);
        });
        h.on("error", fail);
        h.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`A ${job} process stopped.`))));
      }),
  );
  try {
    await Promise.all(finished);
  } finally {
    for (const h of helpers) h.kill();
  }
  return found.flat();
}

function loadSherpa(): Sherpa {
  try {
    return createRequire(import.meta.url)("sherpa-onnx-node");
  } catch {
    throw new Told("The speech engine is missing. Install Troop again, or run npm install if you run it from source.");
  }
}
async function main([file, dir, people, threadCount, model]: string[], live: boolean) {
  if (!file || !dir) throw new Told("Nothing to transcribe.");
  const threads = Number(threadCount) || 2;
  // Anything but "accurate" is the fast model, so an older caller gets the new default.
  const choice: WordsModel = model === "accurate" ? "accurate" : "fast";
  // While the meeting goes on, only the live words' model is needed to start; the transcript's comes after.
  await getModels(dir, live ? LIGHT : [...LIGHT, ...WORDS[choice]]);
  // Loaded here only to say clearly when it is missing.
  loadSherpa();
  report({ stage: "words", share: 0 });
  const seconds = () => samplesIn(file) / RATE;
  // Both go on at once. Only the words are reported until they are done.
  let wordsDone = false;
  let voiced = 0;
  let heard = 0;
  const share = () => voiced / blockCount(file);
  const found =
    // While the meeting goes on, how many talk may still be changed.
    Number(people) === 1 && !live
      ? Promise.resolve([])
      : shared<Local>("voices", file, dir, threads, live, choice, (note) => {
          if (!("found" in note)) return;
          voiced++;
          if (wordsDone) report({ stage: "voices", share: share() });
        });
  // A failure is dealt with where it is awaited, not while the words are still being written.
  found.catch(() => {});
  // Live, the transcript's model is downloaded beside the words helper, which waits for it.
  const big = live
    ? getModels(dir, WORDS[choice]).then(() => {
        if (!heard) report({ stage: "words", share: 0 });
      })
    : Promise.resolve();
  const [words] = await Promise.all([
    shared<Word>("words", file, dir, threads, live, choice, (note) => {
      if ("words" in note) report(note);
      if (!("heard" in note)) return;
      heard += note.heard;
      report({ stage: "words", share: Math.min(1, heard / seconds()) });
    }),
    big,
  ]);
  if (!words.length) throw new Told("No speech was heard in this recording. Check that the right microphone was used.");
  wordsDone = true;
  report({ stage: "voices", share: share() });
  const talked = Number(live ? readFileSync(doneFile(file), "utf8") : people) || 0;
  // The words are there before the names: they are shown while the names are worked out. One person needs no names.
  if (talked !== 1) await report({ draft: weave(words, []).map((s) => ({ at: s.start, text: s.text })) });
  const locals = await found;
  // One person talking has no one to tell apart, so no voice is learnt from it.
  const told = talked === 1 ? null : tell(locals, talked);
  await report({ segments: weave(words, told?.turns ?? []), seconds: seconds(), prints: told?.prints });
}
/** A helper process; see shared(). */
async function help(job: keyof typeof JOBS, [file, dir, first, step, live, model]: string[]) {
  process.on("disconnect", () => process.exit(1));
  const models = await getModels(dir ?? "", LIGHT);
  const choice: WordsModel = model === "accurate" ? "accurate" : "fast";
  await JOBS[job](loadSherpa(), models, file ?? "", Number(first), Number(step), live === "live", choice);
  process.exit(0);
}

const SAY_MISSING =
  "The speech model is not on this computer yet. Record a meeting or add a recording file under Meetings, on your own data, and it is downloaded.";
/** Ask Shlomi's button: the sound comes in on stdin, the words go out as one report. Downloads nothing. */
async function say([dir, model]: string[]) {
  const choice: WordsModel = model === "accurate" ? "accurate" : "fast";
  const names: (keyof Models)[] = ["speech", ...WORDS[choice]];
  if (!dir || names.some((n) => !existsSync(modelPath(dir, n)))) throw new Told(SAY_MISSING);
  const m = Object.fromEntries(names.map((n) => [n, modelPath(dir, n)])) as Partial<Models>;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const bytes = Buffer.concat(chunks);
  // Copied: the bytes may start at an odd offset, and each sample is 16 bit.
  const pcm = new Int16Array(bytes.length >> 1);
  new Uint8Array(pcm.buffer).set(bytes.subarray(0, pcm.length * 2));
  const samples = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) samples[i] = (pcm[i] ?? 0) / 32768;
  const sherpa = loadSherpa();
  const speechIn = speechFinder(sherpa, m as Models, LONGEST);
  const recognizer = new sherpa.OfflineRecognizer(wordsConfig(m, false, choice));
  await report({ said: await sayWords(recognizer, speechIn, samples, choice) });
}

function fail(e: unknown) {
  report({ error: e instanceof Told ? e.message : "The speech engine stopped unexpectedly." });
  if (!(e instanceof Told)) console.error(e);
  process.exit(1);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  // Troop was closed: nobody is left to hear the answer.
  process.stdout.on("error", () => process.exit(1));
  const args = process.argv.slice(2);
  const job = args[0] === "--words" ? "words" : args[0] === "--voices" ? "voices" : null;
  const live = args[0] === "--live";
  const said = args[0] === "--say";
  // While recording, this waits for hours. It must not outlive Troop.
  if (live) process.stdin.on("end", () => process.exit(1)).resume();
  const run = said ? say(args.slice(1)) : job ? help(job, args.slice(1)) : main(live ? args.slice(1) : args, live);
  run.then(() => (live || said) && process.exit(0), fail);
}
