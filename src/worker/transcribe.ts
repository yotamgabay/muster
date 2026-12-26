/**
 * Turns a recording into a transcript with names for each voice, on this computer.
 * Runs as its own process: speech models need up to two gigabytes, and it goes back the moment this ends.
 *
 *   node transcribe.ts <recording.pcm> <models folder> <people, 0 = find out> <threads>
 *
 * The recording is 16 kHz mono, 16 bit. Reports one JSON object per line on stdout; see Report.
 */
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
} from "node:fs";
import { open, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { cluster, type Local, type Turn, toTurns, windows } from "./voices.ts";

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
} as const satisfies Record<string, readonly [path: string, sha256: string, bytes: number]>;
type Models = Record<keyof typeof FILES, string>;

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
  /** The last words said, while a meeting is being recorded. */
  | { words: string[] }
  | { segments: Spoken[]; seconds: number }
  | { error: string };

class Told extends Error {}
/** Resolves once it is written: leaving earlier would cut a long transcript off. */
export const report = (r: Report) =>
  new Promise<void>((sent) => process.stdout.write(`${JSON.stringify(r)}\n`, () => sent()));

/* Models: fetched once, about 100 MB */

async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest("hex");
}
async function download(url: string, file: string, onBytes: (n: number) => void) {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok || !res.body)
    throw new Told(`Could not download the speech model from huggingface.co. Check that your network allows it.`);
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
async function getModels(dir: string): Promise<Models> {
  mkdirSync(dir, { recursive: true });
  const names = Object.keys(FILES) as (keyof Models)[];
  // The fingerprint is part of the name, so a finished file never needs checking again and an update gets its own.
  const path = (n: keyof Models) => join(dir, `${n}-${FILES[n][1].slice(0, 12)}`);
  const missing = names.filter((n) => !existsSync(path(n)));
  const total = missing.reduce((sum, n) => sum + FILES[n][2], 0);
  let bytes = 0;
  let shown = 0;
  for (const n of missing) {
    const part = `${path(n)}.${process.pid}.part`;
    try {
      await download(`${HOST}/${FILES[n][0]}`, part, (k) => {
        bytes += k;
        if (bytes - shown < total / 50) return;
        shown = bytes;
        report({ stage: "models", share: bytes / total });
      });
      if ((await sha256(part)) !== FILES[n][1])
        throw new Told("The downloaded speech model is damaged or was changed on the way. Try again.");
      renameSync(part, path(n));
    } finally {
      await rm(part, { force: true });
    }
  }
  return Object.fromEntries(names.map((n) => [n, path(n)])) as Models;
}

/* Audio */

const BLOCK = 300;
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

const samplesIn = (file: string) => (statSync(file, { throwIfNoEntry: false })?.size ?? 0) >> 1;
const blockCount = (file: string) => Math.max(1, Math.ceil(samplesIn(file) / RATE / BLOCK));
/** A recording that is still going on is complete once it says so. */
const complete = (file: string, live: boolean) => !live || existsSync(doneFile(file));

/** Called every moment while a meeting goes on, between and during blocks. */
type Tick = () => Promise<unknown>;

/** Waits until `enough`, or until the recording is complete. */
async function arrival(file: string, live: boolean, enough: number, tick?: Tick) {
  let size = samplesIn(file);
  let grown = Date.now();
  while (!complete(file, live) && size <= enough) {
    await tick?.();
    await setTimeout(tick ? 700 : 2000);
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
export async function* blocks(file: string, first: number, step: number, live = false, tick?: Tick) {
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
      const edge = (n: number) => {
        if (n <= 0) return 0;
        if (n >= count) return size;
        const look = (n * BLOCK - LOOK) * RATE;
        return look + quietest(read(fd, look, n * BLOCK * RATE));
      };
      from = edge(i);
      samples = read(fd, from, edge(i + 1));
    } finally {
      closeSync(fd);
    }
    yield { index: i, samples, at: from / RATE };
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
function captions(recognizer: InstanceType<Sherpa["OnlineRecognizer"]>, file: string) {
  const stream = recognizer.createStream();
  const said: string[] = [];
  let heard = 0;
  let shown = "";
  return async () => {
    const size = samplesIn(file);
    // Never far behind: after a wait, only the last few seconds are worth showing.
    heard = Math.max(heard, size - 10 * RATE);
    if (size - heard < RATE / 2) return;
    const fd = openSync(file, "r");
    let samples: Float32Array;
    try {
      // Loudness is judged over ten seconds, so that a silence is not turned up into noise.
      samples = level(read(fd, Math.max(0, size - 10 * RATE), size)).subarray(heard - size);
    } finally {
      closeSync(fd);
    }
    heard = size;
    stream.acceptWaveform({ samples, sampleRate: RATE });
    while (recognizer.isReady(stream)) recognizer.decode(stream);
    const r = recognizer.getResult(stream);
    const now = joinPieces(r.tokens, r.timestamps).map((w) => w.text);
    const words = [...said, ...now].slice(-SHOWN);
    if (recognizer.isEndpoint(stream)) {
      said.push(...now);
      said.splice(0, said.length - SHOWN);
      recognizer.reset(stream);
    }
    if (words.join(" ") === shown) return;
    shown = words.join(" ");
    await send({ words });
  };
}

/** Writes down the words of every `step`-th block, starting at `first`. */
async function hear(sherpa: Sherpa, m: Models, file: string, first: number, step: number, live: boolean) {
  const recognizer = new sherpa.OnlineRecognizer({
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
  });
  const tick = live ? captions(recognizer, file) : undefined;
  for await (const block of blocks(file, first, step, live, tick)) {
    const words: Word[] = [];
    const stream = recognizer.createStream();
    const take = () => {
      const r = recognizer.getResult(stream);
      const offset = block.at + (r.start_time ?? 0);
      words.push(...joinPieces(r.tokens, r.timestamps).map((w) => ({ ...w, at: w.at + offset })));
    };
    const drain = () => {
      while (recognizer.isReady(stream)) {
        recognizer.decode(stream);
        if (!recognizer.isEndpoint(stream)) continue;
        take();
        recognizer.reset(stream);
      }
    };
    // Only for the words: turned up, the voices of one of the test meetings could no longer be told apart.
    const loud = level(block.samples);
    for (let at = 0; at < loud.length; at += 10 * RATE) {
      const samples = loud.subarray(at, at + 10 * RATE);
      stream.acceptWaveform({ samples, sampleRate: RATE });
      drain();
      await send({ heard: samples.length / RATE });
      await tick?.();
    }
    // The model looks ahead, so the last words only come out once more sound follows.
    stream.acceptWaveform({ samples: new Float32Array(RATE * 1.5), sampleRate: RATE });
    stream.inputFinished();
    drain();
    take();
    await send({ block: block.index, found: words });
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
  const sorted = turns.toSorted((a, b) => a.start - b.start);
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

/** One finder of speech for all blocks: a new one each time would keep the old ones in memory. */
function speechFinder(sherpa: Sherpa, m: Models) {
  const vad = new sherpa.Vad(
    {
      sileroVad: {
        model: m.speech,
        threshold: 0.4,
        minSilenceDuration: 0.25,
        minSpeechDuration: 0.2,
        maxSpeechDuration: 20,
        windowSize: 512,
      },
      sampleRate: RATE,
      numThreads: 1,
    },
    BLOCK + 60,
  );
  return (samples: Float32Array) => {
    vad.reset();
    const found: { start: number; end: number }[] = [];
    const take = () => {
      while (!vad.isEmpty()) {
        const s = vad.front(false);
        found.push({ start: s.start / RATE, end: (s.start + s.samples.length) / RATE });
        vad.pop();
      }
    };
    for (let i = 0; i + 512 <= samples.length; i += 512) {
      vad.acceptWaveform(samples.subarray(i, i + 512));
      take();
    }
    vad.flush();
    take();
    return found;
  };
}

/** Tells apart the voices of every `step`-th block, starting at `first`. */
async function listen(sherpa: Sherpa, m: Models, file: string, first: number, step: number, live: boolean) {
  const extractor = new sherpa.SpeakerEmbeddingExtractor({ model: m.voices, numThreads: 1 });
  const speechIn = speechFinder(sherpa, m);
  for await (const block of blocks(file, first, step, live)) {
    const prints = windows(speechIn(block.samples)).flatMap((w) => {
      const stream = extractor.createStream();
      stream.acceptWaveform({ samples: block.samples.subarray(w.start * RATE, w.end * RATE), sampleRate: RATE });
      stream.inputFinished();
      if (!extractor.isReady(stream)) return [];
      return [{ from: w.from + block.at, to: w.to + block.at, print: [...extractor.compute(stream, false)] }];
    });
    await send({ block: block.index, found: cluster(prints) });
  }
}

/* Helpers: the models use one core each, so the blocks are shared out over a few processes. */

type Note<T> = { heard: number } | { words: string[] } | { block: number; found: T[] };
const send = <T>(note: Note<T>) => new Promise((sent) => process.send?.(note, sent));

const JOBS = { words: hear, voices: listen };
/** Each takes a few hundred MB, on a laptop that has other things to do. */
const HELPERS = { words: 2, voices: 2 };

async function shared<T>(
  job: keyof typeof JOBS,
  file: string,
  dir: string,
  threads: number,
  live: boolean,
  onNote: (note: Note<T>) => void,
): Promise<T[]> {
  // One each while the meeting goes on: there is time, and the laptop is busy recording.
  const step = live ? 1 : Math.min(threads, HELPERS[job], blockCount(file));
  const found: T[][] = [];
  const helpers = Array.from({ length: step }, (_, first) =>
    fork(import.meta.filename, [`--${job}`, file, dir, String(first), String(step), live ? "live" : ""], {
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
    throw new Told("The speech engine is missing. Run npm install in the Muster folder, then try again.");
  }
}
async function main([file, dir, people, threadCount]: string[], live: boolean) {
  if (!file || !dir) throw new Told("Nothing to transcribe.");
  const threads = Number(threadCount) || 2;
  await getModels(dir);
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
      : shared<Local>("voices", file, dir, threads, live, (note) => {
          if (!("found" in note)) return;
          voiced++;
          if (wordsDone) report({ stage: "voices", share: share() });
        });
  // A failure is dealt with where it is awaited, not while the words are still being written.
  found.catch(() => {});
  const words = await shared<Word>("words", file, dir, threads, live, (note) => {
    if ("words" in note) report({ words: note.words });
    if (!("heard" in note)) return;
    heard += note.heard;
    report({ stage: "words", share: Math.min(1, heard / seconds()) });
  });
  if (!words.length) throw new Told("No speech was heard in this recording. Check that the right microphone was used.");
  wordsDone = true;
  report({ stage: "voices", share: share() });
  const locals = await found;
  const talked = Number(live ? readFileSync(doneFile(file), "utf8") : people) || 0;
  await report({ segments: weave(words, talked === 1 ? [] : toTurns(locals, talked)), seconds: seconds() });
}
/** A helper process; see shared(). */
async function help(job: keyof typeof JOBS, [file, dir, first, step, live]: string[]) {
  process.on("disconnect", () => process.exit(1));
  const models = await getModels(dir ?? "");
  await JOBS[job](loadSherpa(), models, file ?? "", Number(first), Number(step), live === "live");
  process.exit(0);
}

function fail(e: unknown) {
  report({ error: e instanceof Told ? e.message : "The speech engine stopped unexpectedly." });
  if (!(e instanceof Told)) console.error(e);
  process.exit(1);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  // Muster was closed: nobody is left to hear the answer.
  process.stdout.on("error", () => process.exit(1));
  const args = process.argv.slice(2);
  const job = args[0] === "--words" ? "words" : args[0] === "--voices" ? "voices" : null;
  const live = args[0] === "--live";
  // While recording, this waits for hours. It must not outlive Muster.
  if (live) process.stdin.on("end", () => process.exit(1)).resume();
  (job ? help(job, args.slice(1)) : main(live ? args.slice(1) : args, live)).then(() => live && process.exit(0), fail);
}
