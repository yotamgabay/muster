import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { normalizeLlmUrl } from "@/lib/sync/validate";
import {
  blocks,
  clearParts,
  decodeWords,
  doneFile,
  during,
  FILES,
  joinPieces,
  level,
  quietest,
  report,
  shorten,
  spread,
  weave,
  wordsConfig,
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
  it("asks Whisper for Hebrew, with 4 threads, and 2 while following", () => {
    const m = { wordsEncoder: "e", wordsDecoder: "d", wordsTokens: "t" };
    expect(wordsConfig(m, false)).toMatchObject({
      modelConfig: {
        whisper: { encoder: "e", decoder: "d", language: "he", task: "transcribe" },
        tokens: "t",
        numThreads: 4,
      },
    });
    expect(wordsConfig(m, true).modelConfig.numThreads).toBe(2);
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
