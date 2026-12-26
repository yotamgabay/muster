import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { around, CAP, lanes, markers } from "@/app/meetings/[id]/lanes";
import { Replay } from "@/app/meetings/[id]/replay";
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
    expect(out.lanes.map((l) => [l.name, l.share])).toEqual([
      ["Dana", 83],
      ["Omer", 17],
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
  it("numbers decisions and tasks by time and skips changes, questions and untimed points", () => {
    const lines = [line(1, 1, 50), line(2, 1, 10), line(3, 1, null), line(4, 2, 30)];
    const points = [
      point(1, "decision", 1, "late decision"),
      point(2, "change", 2, "a change"),
      point(3, "todo", 4, "a task"),
      point(4, "question", 2, "a question"),
      point(5, "decision", 3, "untimed"),
      point(6, "todo", null, "no source"),
      point(7, "decision", 2, "early decision"),
    ];
    const out = markers(points, lines, 60);
    expect(out.map((m) => [m.n, m.id, m.kind, m.at])).toEqual([
      [1, 7, "decision", 10],
      [2, 3, "todo", 30],
      [3, 1, "decision", 50],
    ]);
  });

  it("gives close markers their own rows, and falls back to the oldest row when all are busy", () => {
    const lines = [line(1, 1, 10), line(2, 1, 11), line(3, 1, 12), line(4, 1, 13), line(5, 1, 12.5)];
    const points = [1, 2, 3, 4, 5].map((i) => point(i, "todo", i));
    // In time order: 10, 11, 12, 12.5, 13. At 12.5 every row is busy, so it takes the oldest (row 0).
    expect(markers(points, lines, 100).map((m) => m.row)).toEqual([0, 1, 2, 0, 1]);
  });
});

describe("around", () => {
  const lines = Array.from({ length: 11 }, (_, i) => ({ at: (i * 5) as number | null }));
  it("picks the current line and at most nine lines", () => {
    const a = around(lines, 22);
    expect(a.current).toBe(4);
    expect(a.from).toBe(1);
    expect(a.to - a.from).toBe(9);
    expect(lines.slice(a.from, a.to)).toHaveLength(9);
  });
  it("returns -1 before the first line", () => {
    expect(around(lines, -5).current).toBe(-1);
    expect(around([{ at: null }, { at: 3 }], 1).current).toBe(-1);
  });
});

describe("replay", () => {
  const hebrew = "לבדוק את הפריסה לפני יום חמישי";
  const data = [line(1, 1, 0, hebrew), line(2, 2, 9, "Ship it")];
  const render = (
    sound: boolean,
    prompt: string | null = null,
    points: MeetingPoint[] = [point(1, "todo", 1, "Check it")],
  ) => {
    const out = lanes(data, names, 20);
    return renderToStaticMarkup(
      createElement(Replay, {
        lines: data.map((l) => ({ n: l.n, at: l.at, who: names.get(l.voiceId) ?? "", text: l.text })),
        lanes: out,
        markers: markers(points, data, out.end).map((m) => ({ ...m, who: "Dana" })),
        sound,
        dir: "ltr",
        prompt,
      }),
    );
  };

  it("shows the prompt it is given, and no summary link when there is none", () => {
    const html = render(false, "Get the summary");
    expect(html).toContain('href="?tab=summary"');
    expect(html).toContain("Get the summary");
    expect(html).not.toContain("Name the voices");
    expect(render(false, null)).not.toContain("?tab=summary");
  });

  it("renders no play button without sound, and still shows the timeline", () => {
    const html = render(false);
    expect(html).not.toContain('aria-label="Play"');
    expect(html).not.toContain('aria-label="Pause"');
    expect(html).toContain("Dana");
    expect(html).toContain('aria-label="Task 1 at 0:00"');
  });

  it("keeps the timeline left to right and sets Hebrew text to right to left", () => {
    const html = render(false);
    expect(html).toContain('<div dir="ltr"');
    expect(html).toContain('<bdi dir="rtl">');
    expect(html).not.toContain('<div dir="rtl"');
  });

  it("shows the play button when there is sound", () => {
    expect(render(true)).toContain('aria-label="Play"');
  });

  it("shows no marker row when there are no markers, and keeps the lanes and the panel", () => {
    const html = render(false, null, []);
    expect(html.split("Decisions and tasks").length - 1).toBe(1);
    expect(html).not.toContain("height:1.5rem");
    expect(html).toContain("Dana");
    expect(html).toContain("No decisions or tasks with a time yet.");
  });

  it("sizes the marker box to its rows, so one row needs only 1.5rem", () => {
    const html = render(false);
    expect(html).toContain("height:1.5rem");
    expect(html.split("Decisions and tasks").length - 1).toBe(2);
  });

  it("sizes the marker box to three rows when three markers collide", () => {
    // Equal times on line 1 take rows 0, 1 and 2.
    const html = render(false, null, [point(1, "todo", 1), point(2, "todo", 1), point(3, "todo", 1)]);
    expect(html).toContain("height:5rem");
  });

  it("keeps the playhead inside the markers and lanes, so the 0:00 row sits below it", () => {
    const html = render(false);
    const wrapper = html.indexOf('<div class="relative">');
    const playhead = html.indexOf("pointer-events-none");
    const axis = html.indexOf('<div class="mt-2 flex">');
    expect(wrapper).toBeGreaterThan(-1);
    expect(playhead).toBeGreaterThan(wrapper);
    expect(playhead).toBeLessThan(axis);
    // The wrapper closes before the time axis, so the playhead stops above the labels.
    const between = html.slice(wrapper, axis);
    expect(between.split("<div").length - 1).toBe(between.split("</div>").length - 1);
  });
});
