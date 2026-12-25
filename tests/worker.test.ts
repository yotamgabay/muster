import { describe, expect, it } from "vitest";
import { normalizeLlmUrl } from "@/lib/sync/validate";
import { joinPieces, weave } from "@/worker/transcribe";
import { group, type Local, toTurns } from "@/worker/voices";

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
