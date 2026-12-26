import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { normalizeLlmUrl } from "@/lib/sync/validate";
import { blocks, doneFile, joinPieces, level, quietest, report, weave } from "@/worker/transcribe";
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
    const spy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(((_chunk: string, cb?: () => void) => {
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
