import { describe, expect, it } from "vitest";
import { BARS, CAP, groupMarks, lanes, markers, step, wave } from "@/app/meetings/[id]/lanes";
import type { MeetingLine, MeetingPoint } from "@/lib/types";

const names = new Map([
  [1, "Dana"],
  [2, "Omer"],
  [3, "Noa"],
]);
const line = (n: number, voiceId: number, at: number | null, text = `line ${n}`): MeetingLine => ({
  n,
  voiceId,
  at,
  text,
});
const point = (id: number, kind: MeetingPoint["kind"], lineNo: number | null, text = `point ${id}`): MeetingPoint => ({
  id,
  meetingId: 1,
  kind,
  text,
  voiceId: null,
  memberId: null,
  owner: "",
  line: lineNo,
  auto: false,
  done: false,
});

describe("lanes", () => {
  it("ends a block where the next line starts", () => {
    const lines = [line(1, 1, 0), line(2, 2, 3), line(3, 1, 20)];
    const out = lanes(lines, names, 30);
    expect(out.lanes[0]).toEqual({
      name: "Dana",
      share: expect.any(Number),
      seconds: 11,
      voices: [1],
      blocks: [
        { n: 1, from: 0, to: 3 },
        { n: 3, from: 20, to: 28 },
      ],
    });
    expect(out.lanes[1]?.blocks).toEqual([{ n: 2, from: 3, to: 11 }]);
  });

  it("caps a block after a pause at CAP seconds past its start", () => {
    expect(CAP).toBe(8);
    const out = lanes([line(1, 1, 0), line(2, 2, 100)], names, 120);
    expect(out.lanes[0]?.blocks).toEqual([{ n: 1, from: 0, to: 8 }]);
  });

  it("merges voices with the same name into one lane and takes shares from block lengths", () => {
    const same = new Map([
      [1, "Dana"],
      [2, "Dana"],
      [3, "Omer"],
    ]);
    // Blocks: Dana 8 s (0-8) and 2 s (10-12); Omer 2 s (12-14). Talk is 12 s.
    const out = lanes([line(1, 1, 0), line(2, 2, 10), line(3, 3, 12)], same, 14);
    expect(out.lanes.map((l) => [l.name, l.share, l.seconds, l.voices])).toEqual([
      ["Dana", 83, 10, [1, 2]],
      ["Omer", 17, 2, [3]],
    ]);
    expect(out.lanes[0]?.blocks).toHaveLength(2);
    expect(out.talk).toBe(12);
  });

  it("gives an untimed line no block, and gives no lanes or NaN for no timed lines", () => {
    const untimed = lanes([line(1, 1, null), line(2, 2, 5), line(3, 1, null)], names, 60);
    expect(untimed.lanes.map((l) => l.name)).toEqual(["Omer"]);
    expect(untimed.lanes[0]?.blocks).toEqual([{ n: 2, from: 5, to: 13 }]);

    const none = lanes([], names, 0);
    expect(none).toEqual({ end: 0, lanes: [], talk: 0 });
    const onlyUntimed = lanes([line(1, 1, null)], names, 60);
    expect(onlyUntimed.lanes).toEqual([]);
    expect(JSON.stringify(onlyUntimed)).not.toContain("NaN");
  });

  it("ends the last block at the recording's length when that falls inside the cap", () => {
    expect(lanes([line(1, 1, 5)], names, 7).lanes[0]?.blocks).toEqual([{ n: 1, from: 5, to: 7 }]);
    expect(lanes([line(1, 1, 5)], names, 20).lanes[0]?.blocks).toEqual([{ n: 1, from: 5, to: 13 }]);
  });

  it("takes the length of the meeting as the end when it runs longer than its lines", () => {
    expect(lanes([line(1, 1, 5)], names, 7).end).toBe(7);
    expect(lanes([line(1, 1, 5)], names, 30).end).toBe(30);
    expect(lanes([line(1, 1, 5)], names, 1).end).toBe(13);
  });

  it("copes with equal and unsorted starts", () => {
    const out = lanes([line(1, 1, 5), line(2, 1, 5), line(3, 1, 2)], names, 0);
    expect(out.lanes[0]?.blocks).toEqual([
      { n: 3, from: 2, to: 5 },
      { n: 1, from: 5, to: 5 },
      { n: 2, from: 5, to: 13 },
    ]);
    expect(out.talk).toBe(11);
  });
});

describe("markers", () => {
  it("lists tasks, decisions and questions by time, and skips changes and untimed points", () => {
    const lines = [line(1, 1, 50), line(2, 1, 10), line(3, 1, null), line(4, 2, 30)];
    const points = [
      point(1, "decision", 1, "late decision"),
      point(2, "change", 2, "a change"),
      point(3, "todo", 4, "a task"),
      point(8, "question", 2, "a question"),
      point(5, "decision", 3, "untimed"),
      point(6, "todo", null, "no source"),
      point(7, "decision", 2, "early decision"),
    ];
    expect(markers(points, lines)).toEqual([
      { id: 7, kind: "decision", text: "early decision", at: 10 },
      { id: 8, kind: "question", text: "a question", at: 10 },
      { id: 3, kind: "todo", text: "a task", at: 30 },
      { id: 1, kind: "decision", text: "late decision", at: 50 },
    ]);
  });
});

describe("wave", () => {
  const bars = (d: string) => d.split("M").length - 1;

  it("draws a bar for each sample a block holds, split at the position", () => {
    const blocks = [{ n: 1, from: 0, to: 100 }];
    expect(bars(wave(blocks, 100, 0, Number.POSITIVE_INFINITY))).toBe(BARS);
    expect(bars(wave(blocks, 100, 0, 50))).toBe(BARS / 2);
    expect(bars(wave(blocks, 100, 50, Number.POSITIVE_INFINITY))).toBe(BARS / 2);
    // The first bar: sample 0, 3 high each way from the middle.
    expect(wave(blocks, 100, 0, 0.3)).toBe("M1.9 12.0V18.0");
  });

  it("gives a block too short to hold a sample one bar", () => {
    expect(bars(wave([{ n: 1, from: 100, to: 101 }], 7200, 0, Number.POSITIVE_INFINITY))).toBe(1);
    expect(bars(wave([{ n: 1, from: 7200, to: 7200 }], 7200, 0, Number.POSITIVE_INFINITY))).toBe(1);
  });

  it("is an empty path when there is nothing to draw", () => {
    expect(wave([], 100, 0, 100)).toBe("M0 0");
    expect(wave([{ n: 1, from: 50, to: 60 }], 100, 0, 10)).toBe("M0 0");
    expect(wave([], 0, 0, 0)).toBe("M0 0");
  });
});

describe("groupMarks", () => {
  it("groups marks within 1.5% of the end of the group's first one", () => {
    const marks = [0, 1, 1.5, 2, 50, 99, 100].map((at) => ({ at }));
    expect(groupMarks(marks, 100).map((g) => g.map((m) => m.at))).toEqual([[0, 1, 1.5], [2], [50], [99, 100]]);
    expect(groupMarks([], 100)).toEqual([]);
  });
});

describe("step", () => {
  const times = [0, 10, 20];
  it("goes to the neighbouring moment, with a second of slack", () => {
    expect(step(times, 10, "prev")).toBe(0);
    expect(step(times, 10, "next")).toBe(20);
    expect(step(times, 11, "prev")).toBe(0);
    expect(step(times, 11.5, "prev")).toBe(10);
    expect(step(times, 9, "next")).toBe(20);
    expect(step(times, 8.5, "next")).toBe(10);
  });
  it("gives nothing past either end", () => {
    expect(step(times, 0, "prev")).toBeUndefined();
    expect(step(times, 20, "next")).toBeUndefined();
    expect(step([], 5, "next")).toBeUndefined();
  });
});
