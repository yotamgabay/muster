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
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  statSync,
} from "node:fs";
import { open, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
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
  { stage: "models" | "words" | "voices"; share: number } | { segments: Spoken[]; seconds: number } | { error: string };

class Told extends Error {}
const report = (r: Report) => process.stdout.write(`${JSON.stringify(r)}\n`);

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

function* pieces(file: string, seconds: number) {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size >> 1;
    const buffer = new Int16Array(seconds * RATE);
    for (let at = 0; at < size; ) {
      const n = readSync(fd, buffer, 0, buffer.byteLength, at * 2) >> 1;
      if (!n) return;
      // Filled by hand: Float32Array.from with a function takes several times the memory while it works.
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) samples[i] = (buffer[i] ?? 0) / 32768;
      yield { samples, at, size };
      at += n;
    }
  } finally {
    closeSync(fd);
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

async function hear(sherpa: Sherpa, m: Models, file: string, threads: number): Promise<Word[]> {
  const recognizer = new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: m.encoder, decoder: m.decoder, joiner: m.joiner },
      tokens: m.tokens,
      modelType: "zipformer2",
      numThreads: threads,
      provider: "cpu",
    },
    decodingMethod: "greedy_search",
    enableEndpoint: true,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: 1,
    rule3MinUtteranceLength: 60,
  });
  const words: Word[] = [];
  const stream = recognizer.createStream();
  const take = () => {
    const r = recognizer.getResult(stream);
    const offset = r.start_time ?? 0;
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
  for (const p of pieces(file, 10)) {
    stream.acceptWaveform({ samples: p.samples, sampleRate: RATE });
    drain();
    report({ stage: "words", share: Math.min(1, (p.at + p.samples.length) / p.size) });
    // The voices are told apart at the same time, and their answers need a moment to be taken in.
    await setImmediate();
  }
  // The model looks ahead, so the last words only come out once more sound follows.
  stream.acceptWaveform({ samples: new Float32Array(RATE * 1.5), sampleRate: RATE });
  stream.inputFinished();
  drain();
  take();
  return words;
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

const BLOCK = 300;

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

/** Listens to every `step`-th block, starting at `first`, and sends back the voices in it. */
async function listen(sherpa: Sherpa, m: Models, file: string, first: number, step: number) {
  const extractor = new sherpa.SpeakerEmbeddingExtractor({ model: m.voices, numThreads: 1 });
  const speechIn = speechFinder(sherpa, m);
  let n = 0;
  for (const p of pieces(file, BLOCK)) {
    if (n++ % step !== first) continue;
    const offset = p.at / RATE;
    const prints = windows(speechIn(p.samples)).flatMap((w) => {
      const stream = extractor.createStream();
      stream.acceptWaveform({ samples: p.samples.subarray(w.start * RATE, w.end * RATE), sampleRate: RATE });
      stream.inputFinished();
      if (!extractor.isReady(stream)) return [];
      return [{ from: w.from + offset, to: w.to + offset, print: [...extractor.compute(stream, false)] }];
    });
    await new Promise((sent) => process.send?.(cluster(prints), sent));
  }
}

/** Each takes about 400 MB, on a laptop that has other things to do. */
const HELPERS = 2;
/** The voice model uses one core, so the blocks are shared out over a few processes. */
async function voices(
  file: string,
  dir: string,
  seconds: number,
  processes: number,
  onShare: (share: number) => void,
): Promise<Local[]> {
  const blocks = Math.ceil(seconds / BLOCK);
  const step = Math.min(processes, HELPERS, blocks);
  const found: Local[][] = [];
  let done = 0;
  const helpers = Array.from({ length: step }, (_, first) =>
    fork(import.meta.filename, ["--voices", file, dir, String(first), String(step)], { stdio: "ignore" }),
  );
  const finished = helpers.map(
    (h, first) =>
      new Promise<void>((ok, fail) => {
        let block = first;
        h.on("message", (l: Local[]) => {
          // Filed by block: helpers answer in any order, and the result should not depend on it.
          found[block] = l;
          block += step;
          onShare(++done / blocks);
        });
        h.on("error", fail);
        h.on("exit", (code) => (code === 0 ? ok() : fail(new Error("A voice process stopped."))));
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
async function main([file, dir, people, threadCount]: string[]) {
  if (!file || !dir) throw new Told("Nothing to transcribe.");
  const threads = Number(threadCount) || 2;
  const models = await getModels(dir);
  const sherpa = loadSherpa();
  report({ stage: "words", share: 0 });
  const seconds = statSync(file).size / 2 / RATE;
  // Both go on at once. Only the words are reported until they are done.
  let wordsDone = false;
  let share = 0;
  const found =
    Number(people) === 1
      ? Promise.resolve([])
      : voices(file, dir, seconds, threads, (s) => {
          share = s;
          if (wordsDone) report({ stage: "voices", share });
        });
  // A failure is dealt with where it is awaited, not while the words are still being written.
  found.catch(() => {});
  const words = await hear(sherpa, models, file, threads);
  if (!words.length) throw new Told("No speech was heard in this recording. Check that the right microphone was used.");
  wordsDone = true;
  report({ stage: "voices", share });
  report({ segments: weave(words, toTurns(await found, Number(people) || 0)), seconds });
}
/** A helper process; see voices(). */
async function help([file, dir, first, step]: string[]) {
  process.on("disconnect", () => process.exit(1));
  await listen(loadSherpa(), await getModels(dir ?? ""), file ?? "", Number(first), Number(step));
  process.exit(0);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  // Muster was closed: nobody is left to hear the answer.
  process.stdout.on("error", () => process.exit(1));
  const args = process.argv.slice(2);
  (args[0] === "--voices" ? help(args.slice(1)) : main(args)).catch((e) => {
    report({ error: e instanceof Told ? e.message : "The speech engine stopped unexpectedly." });
    if (!(e instanceof Told)) console.error(e);
    process.exit(1);
  });
}
