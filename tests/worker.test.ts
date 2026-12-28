import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeLlmUrl } from "@/lib/sync/validate";
import {
  blocks,
  clearParts,
  decodeFast,
  decodeWords,
  doneFile,
  during,
  FILES,
  getModels,
  hearPrints,
  hearVoices,
  joinPieces,
  level,
  quietest,
  report,
  shorten,
  spread,
  type Word,
  weave,
  wordsConfig,
  writeDown,
} from "@/worker/transcribe";
import { cluster, group, type Local, toTurns, windows } from "@/worker/voices";

const local = (print: number[], seconds: number, start = 0): Local => ({
  print,
  seconds,
  turns: [{ start, end: start + seconds }],
});

describe("voices", () => {
  const ana = [1, 0.1, 0];
  const noor = [0, 1, 0.1];
  it("joins one person's voice across blocks", () => {
    const l = [local(ana, 30), local(noor, 30), local([0.9, 0.2, 0], 30), local([0, 0.9, 0.2], 30)];
    const [a, b, c, d] = group(l, 2);
    expect([a === c, b === d, a !== b]).toEqual([true, true, true]);
    expect(new Set(group(l, 0)).size).toBe(2);
  });
  it("does not let a cough take a place that belongs to a person", () => {
    const l = [local(ana, 30), local(noor, 30), local([0.1, 0.1, 1], 1)];
    expect(new Set(group(l, 2)).size).toBe(2);
    expect(group(l, 2)[0]).not.toBe(group(l, 2)[1]);
  });
  it("copes with nothing, one voice, and more people than voices", () => {
    expect(group([], 3)).toEqual([]);
    expect(group([local(ana, 2)], 0)).toEqual([0]);
    expect(new Set(group([local(ana, 30), local(noor, 30)], 9)).size).toBe(2);
  });
  it("numbers voices in the order they speak", () => {
    expect(toTurns([local(ana, 20, 50), local(noor, 20, 0)], 2).map((t) => t.speaker)).toEqual([0, 1]);
  });
});

describe("voices within a block", () => {
  it("covers speech with windows, and gives every moment to one of them", () => {
    const w = windows([{ start: 10, end: 13 }]);
    expect(w.every((x) => x.end - x.start <= 1.5 && x.start >= 10 && x.end <= 13)).toBe(true);
    expect(w[0]?.from).toBe(10);
    expect(w.at(-1)?.to).toBe(13);
    for (const [i, x] of w.slice(1).entries()) expect(x.from).toBeCloseTo(w[i]?.to ?? 0);
    expect(windows([{ start: 0, end: 0.6 }])).toEqual([{ start: 0, end: 0.6, from: 0, to: 0.6 }]);
  });
  it("puts alike windows together", () => {
    const p = (from: number, print: number[]) => ({ from, to: from + 1, print });
    const found = cluster([p(0, [1, 0]), p(1, [0.9, 0.1]), p(2, [0, 1]), p(3, [1, 0.1])]);
    expect(found.map((l) => l.turns)).toEqual([
      [
        { start: 0, end: 2 },
        { start: 3, end: 4 },
      ],
      [{ start: 2, end: 3 }],
    ]);
    expect(found.map((l) => l.seconds)).toEqual([3, 1]);
    expect(cluster([])).toEqual([]);
  });
});

describe("sound", () => {
  it("turns quiet speech up and leaves loud speech alone", () => {
    const wave = (size: number) => Float32Array.from({ length: 16_000 }, (_, i) => Math.sin(i / 7) * size);
    expect(Math.max(...level(wave(0.01)))).toBeCloseTo(0.2, 2);
    expect(Math.max(...level(wave(0.8)))).toBeCloseTo(0.8, 2);
    expect(level(new Float32Array(100))).toEqual(new Float32Array(100));
  });
  it("finds a pause to cut at", () => {
    const sound = new Float32Array(48_000).fill(0.5);
    sound.fill(0, 20_800, 27_200);
    expect(quietest(sound)).toBeGreaterThanOrEqual(20_800);
    expect(quietest(sound) + 16_000 / 3).toBeLessThanOrEqual(27_200);
  });
});

describe("following a recording", () => {
  const read = async (file: string, live: boolean) => {
    const out: [number, number][] = [];
    for await (const b of blocks(file, 0, 1, live)) out.push([b.at, b.samples.length]);
    return out;
  };
  it("gives the same blocks as reading it afterwards, also when it ends exactly on a block", async () => {
    const dir = mkdtempSync(join(tmpdir(), "muster-"));
    for (const seconds of [20, 300, 601]) {
      const file = join(dir, `${seconds}.pcm`);
      writeFileSync(file, new Uint8Array(seconds * 32_000));
      const after = await read(file, false);
      writeFileSync(doneFile(file), "0");
      expect(await read(file, true)).toEqual(after);
      expect(after.reduce((sum, [, n]) => sum + n, 0)).toBe(seconds * 16_000);
    }
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("words while the meeting goes on", () => {
  const RATE = 16_000;
  /** A tone as 16 kHz, 16 bit sound, silent from `pause[0]` to `pause[1]` seconds when given. */
  const sound = (seconds: number, pause?: [number, number]) => {
    const pcm = new Int16Array(seconds * 16_000);
    for (let i = 0; i < pcm.length; i++) {
      const t = i / 16_000;
      const silent = pause !== undefined && t >= pause[0] && t < pause[1];
      pcm[i] = silent ? 0 : Math.round(Math.sin(i / 7) * 6_000);
    }
    return Buffer.from(pcm.buffer);
  };
  // Each piece of speech gives one word, "a", at the time it starts.
  const recognizer = {
    createStream: () => ({ acceptWaveform: () => {}, setOption: () => {} }),
    decodeAsync: async () => ({ text: "", tokens: [" a"], timestamps: [0] }),
  } as never;
  const speechIn = (samples: Float32Array) => [{ start: 0, end: samples.length / 16_000 }];

  it("writes words down before the recording is stopped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "muster-live-"));
    const file = join(dir, "meeting.pcm");
    writeFileSync(file, sound(100, [25, 26]));
    // If the words wait for Stop, this ends the wait, so the test fails instead of hanging.
    const stop = setTimeout(() => writeFileSync(doneFile(file), "1"), 3_000);
    try {
      let before: boolean | undefined;
      const found: Word[] = [];
      await writeDown(file, 0, 1, true, "fast", recognizer, speechIn, undefined, async (n) => {
        if (!("found" in n)) return;
        if (before === undefined) {
          before = !existsSync(doneFile(file));
          writeFileSync(doneFile(file), "1");
        }
        found.push(...n.found);
      });
      expect(before).toBe(true);
      expect(found.length).toBeGreaterThan(0);
    } finally {
      clearTimeout(stop);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it("gives the same words and times as afterwards, none lost or doubled at the edges", async () => {
    const dir = mkdtempSync(join(tmpdir(), "muster-live-"));
    const whole = sound(75, [25, 26]);
    const full = join(dir, "full.pcm");
    writeFileSync(full, whole);
    const live = join(dir, "live.pcm");
    const cut = 40 * 32_000;
    writeFileSync(live, whole.subarray(0, cut));
    try {
      const heard: Word[] = [];
      let joined = false;
      await writeDown(live, 0, 1, true, "fast", recognizer, speechIn, undefined, async (n) => {
        if (!("found" in n)) return;
        if (!joined) {
          // The rest of the meeting arrives after the first words are written.
          joined = true;
          appendFileSync(live, whole.subarray(cut));
          writeFileSync(doneFile(live), "1");
        }
        heard.push(...n.found);
      });
      const after: Word[] = [];
      await writeDown(full, 0, 1, false, "fast", recognizer, speechIn, undefined, async (n) => {
        if ("found" in n) after.push(...n.found);
      });
      expect(heard.length).toBeGreaterThan(0);
      expect(heard).toEqual(after);
      expect(heard.every((w, i) => i === 0 || w.at > (heard[i - 1]?.at ?? Number.POSITIVE_INFINITY))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("cuts 30 s blocks that cover the whole recording, with no gap or overlap", async () => {
    const dir = mkdtempSync(join(tmpdir(), "muster-cut-"));
    try {
      for (const seconds of [20, 30, 61, 301]) {
        const file = join(dir, `${seconds}.pcm`);
        writeFileSync(file, sound(seconds));
        let end = 0;
        for await (const b of blocks(file, 0, 1, false, undefined, 30)) {
          expect(Math.round(b.at * RATE)).toBe(end);
          expect(b.samples.length).toBeLessThanOrEqual(30 * RATE);
          end += b.samples.length;
        }
        expect(end).toBe(seconds * RATE);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("cuts a 30 s block inside a pause near second 25, not at its first sample", async () => {
    const dir = mkdtempSync(join(tmpdir(), "muster-cut-"));
    const file = join(dir, "pause.pcm");
    writeFileSync(file, sound(40, [25, 26]));
    try {
      const starts: number[] = [];
      for await (const b of blocks(file, 0, 1, false, undefined, 30)) starts.push(b.at);
      expect(starts[1]).toBeGreaterThan(25);
      expect(starts[1]).toBeLessThan(26);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("voices while the meeting goes on", () => {
  const RATE = 16_000;
  type Sent = { block: number; found: Local[] };
  /** A tone as 16 kHz, 16 bit sound, silent during each of the `pauses` given in seconds. */
  const tone = (seconds: number, pauses: [number, number][] = []) => {
    const pcm = new Int16Array(seconds * RATE);
    for (let i = 0; i < pcm.length; i++) {
      const t = i / RATE;
      pcm[i] = pauses.some(([a, b]) => t >= a && t < b) ? 0 : Math.round(Math.sin(i / 7) * 6_000);
    }
    return Buffer.from(pcm.buffer);
  };
  /** Speech as the finder gives it: a run of sound ends at the first silent 512-sample chunk after it. */
  const speechLike = () => {
    let pos = 0;
    let run: number | null = null;
    return {
      reset() {
        pos = 0;
        run = null;
      },
      feed(samples: Float32Array) {
        const found: { start: number; end: number }[] = [];
        for (let i = 0; i + 512 <= samples.length; i += 512) {
          let loud = false;
          for (let k = i; k < i + 512 && !loud; k++) loud = samples[k] !== 0;
          if (loud && run === null) run = pos;
          if (!loud && run !== null) {
            found.push({ start: run / RATE, end: pos / RATE });
            run = null;
          }
          pos += 512;
        }
        return found;
      },
      flush() {
        return run === null ? [] : [{ start: run / RATE, end: pos / RATE }];
      },
    };
  };
  const speechIn = (samples: Float32Array) => {
    const speech = speechLike();
    speech.reset();
    return [...speech.feed(samples), ...speech.flush()];
  };
  /** A print from the sound itself. Too short a window gives none, as a real extractor may. */
  const extractor = (onCompute = () => {}) =>
    ({
      createStream: () => ({
        heard: new Float32Array(0) as Float32Array,
        acceptWaveform(o: { samples: Float32Array }) {
          this.heard = o.samples;
        },
        inputFinished() {},
      }),
      isReady: (s: { heard: Float32Array }) => s.heard.length >= RATE / 4,
      compute: (s: { heard: Float32Array }) => {
        onCompute();
        let sum = 0;
        let squares = 0;
        for (const x of s.heard) {
          sum += x;
          squares += x * x;
        }
        return [sum, squares];
      },
    }) as never;

  it("takes the voices while the meeting goes on, and sends them once it is stopped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "muster-voices-live-"));
    const file = join(dir, "meeting.pcm");
    writeFileSync(file, tone(100, [[25, 26]]));
    // If the voices wait for Stop, this ends the wait, so the test fails instead of hanging.
    const stop = setTimeout(() => writeFileSync(doneFile(file), "1"), 3_000);
    try {
      let taken = 0;
      const sent: { block: number; stopped: boolean }[] = [];
      await hearVoices(
        file,
        0,
        1,
        true,
        extractor(() => {
          if (!existsSync(doneFile(file))) taken++;
        }),
        speechLike(),
        async (n) => {
          if ("found" in n) sent.push({ block: n.block, stopped: existsSync(doneFile(file)) });
        },
      );
      expect(taken).toBeGreaterThan(0);
      expect(sent).toEqual([{ block: 0, stopped: true }]);
    } finally {
      clearTimeout(stop);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it("gives each block the voices that blocks() gives, finished or as the sound comes in", async () => {
    const dir = mkdtempSync(join(tmpdir(), "muster-voices-"));
    try {
      for (const seconds of [100, 300, 601]) {
        const whole = tone(seconds, [
          [25, 26],
          [295, 296],
          [595, 596],
        ]);
        const full = join(dir, `${seconds}.pcm`);
        writeFileSync(full, whole);
        const after: Sent[] = [];
        for await (const b of blocks(full, 0, 1, false))
          after.push({ block: b.index, found: cluster(hearPrints(extractor(), speechIn, b.samples, b.at)) });

        const finished: Sent[] = [];
        await hearVoices(full, 0, 1, false, extractor(), speechLike(), async (n) => {
          if ("found" in n) finished.push(n);
        });
        expect(finished).toEqual(after);

        // The same sound, as the meeting fills it in pieces of 20 s, and the done file last.
        const live = join(dir, `${seconds}-live.pcm`);
        writeFileSync(live, whole.subarray(0, 10 * 32_000));
        let at = 10 * 32_000;
        const filling = setInterval(() => {
          const next = Math.min(whole.length, at + 20 * 32_000);
          appendFileSync(live, whole.subarray(at, next));
          at = next;
          if (at >= whole.length) {
            clearInterval(filling);
            writeFileSync(doneFile(live), "0");
          }
        }, 100);
        const heard: Sent[] = [];
        let block0Done: boolean | undefined;
        try {
          await hearVoices(live, 0, 1, true, extractor(), speechLike(), async (n) => {
            if ("found" in n) {
              heard.push(n);
              if (n.block === 0) block0Done = existsSync(doneFile(live));
            }
          });
        } finally {
          clearInterval(filling);
        }
        expect(heard).toEqual(after);
        // Block 0 was worked out while the meeting was still being recorded.
        if (seconds === 601) expect(block0Done).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("reporting", () => {
  it("resolves only once the line is written, so a process exit cannot cut it off", async () => {
    const sink: { flush?: () => void } = {};
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(((_chunk: string, cb?: () => void) => {
      sink.flush = cb;
      return true;
    }) as never);
    try {
      let done = false;
      const sent = report({ segments: [], seconds: 1 }).then(() => {
        done = true;
      });
      await new Promise((r) => setTimeout(r, 0));
      expect(done).toBe(false);
      sink.flush?.();
      await sent;
      expect(done).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("words", () => {
  it("joins pieces into words", () => {
    expect(joinPieces([" ש", "לום", " ", "ל", "כם"], [0, 0.1, 0.5, 0.6, 0.7])).toEqual([
      { at: 0, text: "שלום" },
      { at: 0.5, text: "לכם" },
    ]);
  });
  it("gives each word to the voice that was on, and breaks at pauses and changes of voice", () => {
    const w = (at: number, text: string) => ({ at, text });
    const turns = [
      { start: 0, end: 2, speaker: 0 },
      { start: 2.2, end: 4, speaker: 1 },
    ];
    const out = weave([w(0.1, "a"), w(1, "b"), w(2.5, "c"), w(9, "d")], turns);
    expect(out.map((s) => [s.speaker, s.text])).toEqual([
      [0, "a b"],
      [1, "c"],
      [1, "d"],
    ]);
    expect(weave([w(0, "a")], [])).toMatchObject([{ speaker: 0, text: "a" }]);
  });
  it("keeps a voice change under 1 s as the speaker on both sides of it", () => {
    const w = (at: number, text: string) => ({ at, text });
    const turns = [
      { start: 0, end: 5, speaker: 0 },
      { start: 5, end: 5.4, speaker: 1 },
      { start: 5.4, end: 10, speaker: 0 },
    ];
    const out = weave([w(4.2, "a"), w(5.1, "b"), w(6, "c")], turns);
    expect(out.map((s) => [s.speaker, s.text])).toEqual([[0, "a b c"]]);
  });
  it("gives a voice change of 1 s or more its own line", () => {
    const w = (at: number, text: string) => ({ at, text });
    const turns = [
      { start: 0, end: 5, speaker: 0 },
      { start: 5, end: 6.2, speaker: 1 },
      { start: 6.2, end: 10, speaker: 0 },
    ];
    const out = weave([w(4.5, "a"), w(5.5, "b"), w(6.5, "c")], turns);
    expect(out.map((s) => s.speaker)).toEqual([0, 1, 0]);
  });
  it("does not change the turns it is given", () => {
    const w = (at: number, text: string) => ({ at, text });
    const turns = [
      { start: 5, end: 5.4, speaker: 1 },
      { start: 0, end: 5, speaker: 0 },
      { start: 5.4, end: 10, speaker: 0 },
    ];
    const before = structuredClone(turns);
    weave([w(4.2, "a"), w(5.1, "b"), w(6, "c")], turns);
    expect(turns).toEqual(before);
  });
});

describe("transcript words", () => {
  it("fetches the Whisper files at a fixed version", () => {
    const base = "Ibrerhim/sherpa-ivrit-whisper/resolve/9fc3559a8040b2a4937132753f0ddeb9469e2e80/";
    expect(FILES.wordsEncoder).toEqual([
      `${base}ivrit-encoder.int8.onnx`,
      "41b70537363ee9bcbc7d547c3961b30eb4428a91afeda822d0d74773830def76",
      674_622_347,
    ]);
    expect(FILES.wordsDecoder).toEqual([
      `${base}ivrit-decoder.int8.onnx`,
      "c7c1a36d901a148e2578a4dc53514437c1cf37e94f04544ae383d7629afc5217",
      361_070_805,
    ]);
    expect(FILES.wordsTokens).toEqual([
      `${base}ivrit-tokens.txt`,
      "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126",
      816_730,
    ]);
  });
  it("fetches the fast files at a fixed version, with their sizes", () => {
    const base = "https://github.com/yotamgabay/muster/releases/download/models-he-1/";
    expect(FILES.fastEncoder).toEqual([
      `${base}encoder.onnx`,
      "bd57c17cc97c80a281a842b8e805379e81bfcfa4019cb8fd9f5d5380ecaa978e",
      655_515_393,
    ]);
    expect(FILES.fastDecoder).toEqual([
      `${base}decoder.onnx`,
      "8f1b19e225299ccb557182e8f2bfd7e28b6522ea00bfdfe8ba694d0dd9efbad3",
      7_257_753,
    ]);
    expect(FILES.fastJoiner).toEqual([
      `${base}joiner.onnx`,
      "5f6e2556b3d57aecc6ec17bd428b0b0464cd3db19af2ea912f63a9a422d50f6b",
      1_739_080,
    ]);
    expect(FILES.fastTokens).toEqual([
      `${base}tokens.txt`,
      "1329afd679db2a4da56fbc69aa370c1530c94a53ebe7e3b9d3c879185d0afd34",
      11_924,
    ]);
  });
  it("asks Whisper for Hebrew, with 4 threads, and 2 while following", () => {
    const m = { wordsEncoder: "e", wordsDecoder: "d", wordsTokens: "t" };
    expect(wordsConfig(m, false, "accurate")).toMatchObject({
      modelConfig: {
        whisper: { encoder: "e", decoder: "d", language: "he", task: "transcribe" },
        tokens: "t",
        numThreads: 4,
      },
    });
    expect(wordsConfig(m, true, "accurate").modelConfig.numThreads).toBe(2);
  });
  it("asks the fast model for its transducer, 128 features, with 4 threads and 2 while following", () => {
    const m = { fastEncoder: "e", fastDecoder: "d", fastJoiner: "j", fastTokens: "t" };
    expect(wordsConfig(m, false, "fast")).toEqual({
      featConfig: { sampleRate: 16_000, featureDim: 128 },
      modelConfig: {
        transducer: { encoder: "e", decoder: "d", joiner: "j" },
        tokens: "t",
        modelType: "nemo_transducer",
        numThreads: 4,
        provider: "cpu",
      },
    });
    expect(wordsConfig(m, true, "fast").modelConfig.numThreads).toBe(2);
  });
  it("gives the fast model's words their own times, counted from where the piece starts", async () => {
    const setOption = vi.fn();
    const recognizer = (tokens: string[], timestamps: number[]) => ({
      createStream: () => ({ acceptWaveform: () => {}, setOption }),
      decodeAsync: async () => ({ text: "", tokens, timestamps }),
    });
    const samples = new Float32Array(16_000);
    expect(await decodeFast(recognizer([" ש", "לום", " לכם"], [0, 0.1, 0.5]) as never, samples, 10)).toEqual([
      { at: 10, text: "שלום" },
      { at: 10.5, text: "לכם" },
    ]);
    expect(setOption).not.toHaveBeenCalled();
    expect(await decodeFast(recognizer([], []) as never, samples, 10)).toEqual([]);
  });
  describe("the fast model's download", () => {
    // The real files are too big for a test: a small stand-in takes the place of the encoder for each test.
    const files = FILES as Record<string, readonly [string, string, number]>;
    const real = files.fastEncoder as readonly [string, string, number];
    const fake = Buffer.from("a small stand-in for the encoder");
    const fix = Buffer.from("72130a0375726c120c706172616b6565742d746474", "hex");
    const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
    afterEach(() => {
      files.fastEncoder = real;
      vi.restoreAllMocks();
    });

    it("adds the missing metadata after the check, and fetches a file only once", async () => {
      files.fastEncoder = [real[0], hash(fake), fake.length];
      const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(fake));
      vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const dir = mkdtempSync(join(tmpdir(), "muster-models-"));
      try {
        const models = await getModels(dir, ["fastEncoder"]);
        expect(fetched).toHaveBeenCalledTimes(1);
        expect(fetched.mock.calls[0]?.[0]).toBe(real[0]);
        expect(readFileSync(models.fastEncoder)).toEqual(Buffer.concat([fake, fix]));
        await getModels(dir, ["fastEncoder"]);
        expect(fetched).toHaveBeenCalledTimes(1);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("leaves no file under its final name when the check fails", async () => {
      files.fastEncoder = [real[0], hash(Buffer.from("something else")), fake.length];
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(fake));
      vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      const dir = mkdtempSync(join(tmpdir(), "muster-models-"));
      try {
        await expect(getModels(dir, ["fastEncoder"])).rejects.toThrow("damaged");
        expect(readdirSync(dir)).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
  it("sets the token rate on every stream before decoding", async () => {
    const calls: string[] = [];
    const recognizer = {
      createStream: () => {
        calls.push("create");
        return {
          setOption: (k: string, v: string) => calls.push(`${k}=${v}`),
          acceptWaveform: () => calls.push("audio"),
        };
      },
      decodeAsync: async () => {
        calls.push("decode");
        return { text: "שלום עולם" };
      },
    };
    const samples = new Float32Array(16_000);
    expect(await decodeWords(recognizer as never, samples)).toBe("שלום עולם");
    await decodeWords(recognizer as never, samples);
    expect(calls).toEqual([
      "create",
      "max_tokens_per_second=25",
      "audio",
      "decode",
      "create",
      "max_tokens_per_second=25",
      "audio",
      "decode",
    ]);
  });
  it("cuts speech over 10 seconds at a pause, into pieces that cover it", () => {
    const sound = new Float32Array(25 * 16_000).fill(0.5);
    // A pause from second 8 to 8.5.
    sound.fill(0, 8 * 16_000, 8 * 16_000 + 8_000);
    const pieces = shorten(sound, [{ start: 0, end: 25 }]);
    expect(pieces.every((p) => p.end - p.start <= 10)).toBe(true);
    expect(pieces[0]?.start).toBe(0);
    expect(pieces.at(-1)?.end).toBe(25);
    for (const [i, p] of pieces.slice(1).entries()) expect(p.start).toBe(pieces[i]?.end);
    expect(pieces[0]?.end).toBeGreaterThanOrEqual(8);
    expect(pieces[0]?.end).toBeLessThanOrEqual(8.5);
  });
  it("leaves short speech and no speech as they are", () => {
    const sound = new Float32Array(30 * 16_000);
    const short = [
      { start: 1, end: 9.5 },
      { start: 12, end: 20 },
    ];
    expect(shorten(sound, short)).toEqual(short);
    expect(shorten(sound, [])).toEqual([]);
  });
  it("spreads the words of a piece evenly over its time", () => {
    expect(spread("  a  b c d ", 0, 4)).toEqual([
      { at: 0, text: "a" },
      { at: 1, text: "b" },
      { at: 2, text: "c" },
      { at: 3, text: "d" },
    ]);
    expect(spread("", 0, 4)).toEqual([]);
    expect(spread("   ", 0, 4)).toEqual([]);
  });
  it("keeps each voice's words with that voice, also across pieces", () => {
    const turns = [
      { start: 0, end: 2, speaker: 0 },
      { start: 3, end: 5, speaker: 1 },
    ];
    const words = [...spread("a b", 0, 2), ...spread("c d", 3, 5)];
    expect(weave(words, turns).map((s) => [s.speaker, s.text])).toEqual([
      [0, "a b"],
      [1, "c d"],
    ]);
  });
  it("calls tick while the work is pending and gives back its value", async () => {
    const tick = vi.fn(async () => {});
    const work = new Promise<number>((done) => setTimeout(() => done(5), 1_000));
    expect(await during(work, tick)).toBe(5);
    expect(tick.mock.calls.length).toBeGreaterThan(0);
  });
  it("passes a rejection on, and works without tick", async () => {
    await expect(during(Promise.reject(new Error("broke")), async () => {})).rejects.toThrow("broke");
    expect(await during(Promise.resolve(3))).toBe(3);
  });
  it("removes the parts of stopped downloads, and keeps running ones and finished files", () => {
    const dir = mkdtempSync(join(tmpdir(), "muster-"));
    const { pid: dead = 0 } = spawnSync(process.execPath, ["-e", ""]);
    writeFileSync(join(dir, `wordsEncoder-41b7.${dead}.part`), "");
    writeFileSync(join(dir, `wordsEncoder-41b7.${process.pid}.part`), "");
    writeFileSync(join(dir, "wordsDecoder-c7c1"), "");
    clearParts(dir);
    expect(existsSync(join(dir, `wordsEncoder-41b7.${dead}.part`))).toBe(false);
    expect(existsSync(join(dir, `wordsEncoder-41b7.${process.pid}.part`))).toBe(true);
    expect(existsSync(join(dir, "wordsDecoder-c7c1"))).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});

it("reads LiteLLM addresses the way people paste them", () => {
  for (const [typed, want] of [
    ["https://llm.acme.com/", "https://llm.acme.com"],
    ["llm.acme.com/v1", "https://llm.acme.com"],
    ["http://litellm:4000/v1/chat/completions", "http://litellm:4000"],
    ["https://acme.com/litellm/ui/", "https://acme.com/litellm"],
    ["ftp://acme.com", null],
    ["https://me:pw@acme.com", null],
    ["two words", null],
  ] as const)
    expect(normalizeLlmUrl(typed), typed).toBe(want);
});
