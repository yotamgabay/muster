/**
 * Scores how well the voices of a meeting are told apart, on recordings with known speakers. Prints a markdown table.
 *
 *   node scripts/score-voices.ts <dataDir> <variant>
 *
 * <dataDir> holds <id>.wav (16 kHz mono, 16 bit) and <id>.rttm for each meeting. The app's models are fetched into it.
 * The other variants need, in it: nemo_en_titanet_large.onnx, wespeaker_en_voxceleb_resnet293_LM.onnx and
 * sherpa-onnx-pyannote-segmentation-3-0/model.onnx. Variants: current, smooth, thresholds, titanet, resnet293,
 * pyannote-campplus, pyannote-titanet. Each runs with 0 people (found out) and with the real count.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blocks, getModels, hearPrints, speechFinder } from "../src/worker/transcribe.ts";
import { cluster, smooth, type Turn, toTurns } from "../src/worker/voices.ts";
import { parseRttm, type Ref, type Score, score } from "./voice-score.ts";

type Sherpa = typeof import("sherpa-onnx-node");
type Print = { from: number; to: number; print: number[] };
interface Loaded {
  id: string;
  /** The recording as raw 16-bit samples, for the blocks. */
  pcm: string;
  /** The WAV file, read again only by the whole-file diarization: keeping floats of every meeting would skew memory. */
  wav: string;
  seconds: number;
  reference: Ref[];
}
interface Result {
  id: string;
  score: Score;
}
interface Row {
  setting: string;
  people: string;
  results: Result[];
}

const MEETINGS = ["ES2004a", "IS1009a", "TS3003a", "EN2002a"];
const SAME = [0.2, 0.3, 0.4];
const ALIKE = [0.55, 0.65, 0.75];
const THRESHOLDS = [0.5, 0.7, 0.9];
const RATE = 16_000;

const loadSherpa = (): Sherpa => createRequire(import.meta.url)("sherpa-onnx-node");

/** The samples of a WAV file, found by its `fmt ` and `data` chunks. Only 16 kHz is taken. */
function readWav(file: string): Int16Array {
  const bytes = readFileSync(file);
  let rate = 0;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = bytes.toString("ascii", at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    if (id === "fmt ") rate = bytes.readUInt32LE(at + 12);
    if (id === "data") {
      if (rate !== RATE) throw new Error(`${file} is not 16 kHz.`);
      const count = Math.floor((Math.min(bytes.length, at + 8 + size) - at - 8) / 2);
      const pcm = new Int16Array(count);
      new Uint8Array(pcm.buffer).set(bytes.subarray(at + 8, at + 8 + count * 2));
      return pcm;
    }
    at += 8 + size + (size % 2);
  }
  throw new Error(`${file} has no data chunk.`);
}

/** The recording as the app reads it: a raw file for the blocks. */
function load(dir: string, id: string, work: string): Loaded {
  const wav = join(dir, `${id}.wav`);
  const pcm16 = readWav(wav);
  const pcm = join(work, `${id}.pcm`);
  writeFileSync(pcm, new Uint8Array(pcm16.buffer));
  return {
    id,
    pcm,
    wav,
    seconds: pcm16.length / RATE,
    reference: parseRttm(readFileSync(join(dir, `${id}.rttm`), "utf8")),
  };
}

const realOf = (m: Loaded) => new Set(m.reference.map((r) => r.speaker)).size;

/** The app's pipeline: each block is clustered alone, then the voices are joined over the whole meeting. */
function voicesOf(perBlock: Print[][], people: number, same?: number, alike?: number): Turn[] {
  return toTurns(
    perBlock.flatMap((prints) => cluster(prints, same)),
    people,
    alike,
  );
}

/** Joins the total of several meetings, weighting each by the frames it scored. */
function total(scores: Score[]) {
  const n = scores.reduce((s, x) => s + x.scored, 0);
  const mean = (k: "merged" | "split" | "lines" | "wrong" | "uncovered") =>
    n ? scores.reduce((s, x) => s + x[k] * x.scored, 0) / n : 0;
  return {
    merged: mean("merged"),
    split: mean("split"),
    lines: mean("lines"),
    wrong: mean("wrong"),
    uncovered: mean("uncovered"),
  };
}

const pct = (share: number) => `${(share * 100).toFixed(1)}%`;

function markdown(variant: string, rows: Row[], secondsPerHour: number): string {
  const out = [
    `## Voice score: ${variant}`,
    "",
    "Far microphone, English, not Hebrew. Shares are of the frames where one known speaker talks and a turn covers them, except Uncovered.",
    "",
    "| Setting | People | Scored | Wrong | Merged | Split | Lines | Uncovered | Per meeting: wrong (found/real, scored minutes) |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  for (const row of rows) {
    const scores = row.results.map((r) => r.score);
    const t = total(scores);
    // A frame is 10 ms, so the scored minutes are the frames divided by 6000.
    const minutes = (s: Score) => (s.scored / 6000).toFixed(1);
    const per = row.results
      .map((r) => `${r.id} ${pct(r.score.wrong)} (${r.score.found}/${r.score.real}, ${minutes(r.score)} min)`)
      .join("; ");
    const scored = scores.reduce((sum, s) => sum + s.scored, 0);
    out.push(
      `| ${row.setting} | ${row.people} | ${(scored / 6000).toFixed(1)} min | ${pct(t.wrong)} | ${pct(t.merged)} | ${pct(t.split)} | ${pct(t.lines)} | ${pct(t.uncovered)} | ${per} |`,
    );
  }
  // On Linux the peak is in kilobytes.
  const megabytes = process.resourceUsage().maxRSS / 1024;
  out.push(
    "",
    `Seconds per audio hour to find the voices: ${secondsPerHour.toFixed(0)}. Peak memory: ${megabytes.toFixed(0)} MB.`,
  );
  return out.join("\n");
}

async function main(dir: string, variant: string) {
  if (!dir || !variant) throw new Error("Usage: score-voices.ts <dataDir> <variant>");
  const sherpa = loadSherpa();
  const models = await getModels(dir, ["speech", "voices"]);
  const work = mkdtempSync(join(tmpdir(), "voice-score-"));
  try {
    const meetings = MEETINGS.map((id) => load(dir, id, work));
    // Time spent finding the voices, and the audio that took it: the speed is their ratio.
    const timing = { took: 0, audio: 0 };
    // One extractor and one speech finder per model file, for all meetings: each new one keeps its model in memory.
    const readers = new Map<
      string,
      { extractor: InstanceType<Sherpa["SpeakerEmbeddingExtractor"]>; speechIn: ReturnType<typeof speechFinder> }
    >();
    const readerOf = (file: string) => {
      let reader = readers.get(file);
      if (!reader) {
        reader = {
          extractor: new sherpa.SpeakerEmbeddingExtractor({ model: file, numThreads: 1 }),
          speechIn: speechFinder(sherpa, models),
        };
        readers.set(file, reader);
      }
      return reader;
    };
    const memo = new Map<string, Promise<Print[][]>>();
    // Prints are taken once per meeting and print model, and shared by every setting that uses them.
    const printsOf = (m: Loaded, file: string) => {
      const key = `${file}\n${m.id}`;
      let got = memo.get(key);
      if (!got) {
        got = (async () => {
          console.error(`${m.id}: taking prints from ${file}`);
          const started = performance.now();
          const { extractor, speechIn } = readerOf(file);
          const out: Print[][] = [];
          for await (const block of blocks(m.pcm, 0, 1))
            out.push(hearPrints(extractor, speechIn, block.samples, block.at));
          timing.took += (performance.now() - started) / 1000;
          timing.audio += m.seconds;
          return out;
        })();
        memo.set(key, got);
      }
      return got;
    };
    // One diarizer per embedding model; the settings change only its clustering.
    const diarizers = new Map<string, InstanceType<Sherpa["OfflineSpeakerDiarization"]>>();
    const diarizerOf = (embedding: string) => {
      let sd = diarizers.get(embedding);
      if (!sd) {
        sd = new sherpa.OfflineSpeakerDiarization({
          segmentation: { pyannote: { model: join(dir, "sherpa-onnx-pyannote-segmentation-3-0", "model.onnx") } },
          embedding: { model: embedding },
          clustering: { numClusters: -1, threshold: 0.5 },
          minDurationOn: 0.3,
          minDurationOff: 0.5,
        });
        diarizers.set(embedding, sd);
      }
      return sd;
    };
    const diarize = (m: Loaded, embedding: string, clusters: number, threshold: number): Turn[] => {
      console.error(`${m.id}: diarizing with ${embedding}, threshold ${threshold}`);
      const pcm16 = readWav(m.wav);
      const samples = new Float32Array(pcm16.length);
      for (let i = 0; i < pcm16.length; i++) samples[i] = (pcm16[i] ?? 0) / 32768;
      const sd = diarizerOf(embedding);
      sd.setConfig({ clustering: { numClusters: clusters, threshold } });
      const started = performance.now();
      const turns = sd.process(samples).map(({ start, end, speaker }) => ({ start, end, speaker }));
      timing.took += (performance.now() - started) / 1000;
      timing.audio += m.seconds;
      return turns;
    };

    const rows: Row[] = [];
    // Runs one setting over every meeting: with 0 people (found out), or with the real count.
    const evaluate = async (
      setting: string,
      real: boolean,
      turnsOf: (m: Loaded, people: number) => Promise<Turn[]>,
    ) => {
      const results: Result[] = [];
      for (const m of meetings) {
        const turns = await turnsOf(m, real ? realOf(m) : 0);
        results.push({ id: m.id, score: score(m.reference, turns) });
      }
      rows.push({ setting, people: real ? "real count" : "0 (find out)", results });
    };
    const sweep = async (file: string, smoothed = false) => {
      for (const same of SAME)
        for (const alike of ALIKE)
          for (const real of [false, true])
            await evaluate(`same ${same}, alike ${alike}${smoothed ? ", smoothed" : ""}`, real, async (m, people) => {
              const turns = voicesOf(await printsOf(m, file), people, same, alike);
              return smoothed ? smooth(turns) : turns;
            });
    };
    const diarizations = async (embedding: string) => {
      for (const threshold of THRESHOLDS)
        await evaluate(`threshold ${threshold}`, false, async (m) => diarize(m, embedding, -1, threshold));
      // With the real count the threshold is not used, so one run is enough.
      await evaluate("real count given", true, async (m, people) => diarize(m, embedding, people, 0.7));
    };

    const campplus = models.voices;
    const titanet = join(dir, "nemo_en_titanet_large.onnx");
    const resnet = join(dir, "wespeaker_en_voxceleb_resnet293_LM.onnx");
    switch (variant) {
      case "current":
        for (const real of [false, true])
          await evaluate("current (same 0.3, alike 0.65)", real, async (m, p) =>
            voicesOf(await printsOf(m, campplus), p),
          );
        break;
      case "smooth":
        for (const real of [false, true])
          await evaluate("current, smoothed (flips under 1 s)", real, async (m, p) =>
            smooth(voicesOf(await printsOf(m, campplus), p)),
          );
        break;
      case "thresholds":
        await sweep(campplus);
        break;
      case "titanet":
        await sweep(titanet);
        break;
      case "resnet293":
        await sweep(resnet);
        break;
      case "pyannote-campplus":
        await diarizations(campplus);
        break;
      case "pyannote-titanet":
        await diarizations(titanet);
        break;
      default:
        throw new Error(`Unknown variant: ${variant}.`);
    }
    const perHour = timing.audio ? (timing.took / timing.audio) * 3600 : 0;
    console.log(markdown(variant, rows, perHour));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const [dir, variant] = process.argv.slice(2);
  main(dir ?? "", variant ?? "").catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
