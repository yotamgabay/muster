import { describe, expect, it } from "vitest";
import { parseRttm, score } from "../scripts/voice-score.ts";
import { smooth } from "../src/worker/voices.ts";

const A = { start: 0, end: 10, speaker: "A" };
const B = { start: 10, end: 20, speaker: "B" };

describe("scoring who speaks when", () => {
  it("puts a person with no voice of their own in merged", () => {
    const s = score([A, B], [{ start: 0, end: 20, speaker: 0 }]);
    expect(s.merged).toBeCloseTo(0.5);
    expect([s.split, s.lines]).toEqual([0, 0]);
  });
  it("puts one person in two voices in split", () => {
    const s = score(
      [{ start: 0, end: 20, speaker: "A" }],
      [
        { start: 0, end: 10, speaker: 0 },
        { start: 10, end: 20, speaker: 1 },
      ],
    );
    expect(s.split).toBeCloseTo(0.5);
    expect([s.merged, s.lines]).toEqual([0, 0]);
  });
  it("puts a line given to another person's voice in lines", () => {
    const s = score(
      [A, B],
      [
        { start: 0, end: 10, speaker: 0 },
        { start: 15, end: 16, speaker: 0 },
        { start: 10, end: 15, speaker: 1 },
        { start: 16, end: 20, speaker: 1 },
      ],
    );
    expect(s.lines).toBeCloseTo(0.05);
    expect([s.merged, s.split]).toEqual([0, 0]);
  });
  it("adds the three to the wrong share, and reports silence no turn covers apart", () => {
    const examples = [
      score([A, B], [{ start: 0, end: 20, speaker: 0 }]),
      score(
        [{ start: 0, end: 20, speaker: "A" }],
        [
          { start: 0, end: 10, speaker: 0 },
          { start: 10, end: 20, speaker: 1 },
        ],
      ),
      score(
        [A, B],
        [
          { start: 0, end: 10, speaker: 0 },
          { start: 15, end: 16, speaker: 0 },
          { start: 10, end: 15, speaker: 1 },
          { start: 16, end: 20, speaker: 1 },
        ],
      ),
    ];
    for (const s of examples) expect(s.wrong).toBeCloseTo(s.merged + s.split + s.lines);
    const quiet = score([A], [{ start: 0, end: 5, speaker: 0 }]);
    expect(quiet.uncovered).toBeCloseTo(0.5);
    expect(quiet.wrong).toBe(0);
  });
  it("reads the speakers of an RTTM file", () => {
    expect(parseRttm("SPEAKER ES2004a 1 12.5 2.0 <NA> <NA> FEE041 <NA> <NA>\nNOTE something\n")).toEqual([
      { start: 12.5, end: 14.5, speaker: "FEE041" },
    ]);
  });
});

describe("smoothing", () => {
  it("removes a flip of 0.4 s between two turns of one speaker", () => {
    expect(
      smooth([
        { start: 0, end: 5, speaker: 0 },
        { start: 5, end: 5.4, speaker: 1 },
        { start: 5.4, end: 10, speaker: 0 },
      ]),
    ).toEqual([{ start: 0, end: 10, speaker: 0 }]);
  });
  it("keeps a short turn between two different speakers", () => {
    const abc = [
      { start: 0, end: 5, speaker: 0 },
      { start: 5, end: 5.4, speaker: 1 },
      { start: 5.4, end: 10, speaker: 2 },
    ];
    expect(smooth(abc)).toEqual(abc);
  });
});
