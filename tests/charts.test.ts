import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { WeeklyTrend } from "@/components/charts";
import { addDays } from "@/lib/dates";
import type { WeekPoint } from "@/lib/types";

function points(n: number): WeekPoint[] {
  return Array.from({ length: n }, (_, i) => ({
    weekStart: addDays("2026-01-05", 7 * i),
    issues: 1,
    points: 3,
    medianCycle: 2,
  }));
}

/** For each chart (work done, then cycle time), the class list of the date in every column; null where there is none. */
function labels(n: number): (string | null)[][] {
  const html = renderToStaticMarkup(createElement(WeeklyTrend, { points: points(n), unit: "tickets" }));
  return html
    .split("<ol")
    .slice(1)
    .map((ol) =>
      ol
        .split("<li")
        .slice(1)
        .map((li) => li.match(/<span class="([^"]*whitespace-nowrap[^"]*)"/)?.[1] ?? null),
    );
}

const shownColumns = (chart: (string | null)[]) => chart.flatMap((c, i) => (c === null ? [] : [i]));

it("centres every date under its column when every column is labelled", () => {
  for (const n of [1, 2, 5, 6]) {
    for (const chart of labels(n)) {
      expect(shownColumns(chart)).toEqual(Array.from({ length: n }, (_, i) => i));
      for (const cls of chart) {
        expect(cls).toContain("left-1/2");
        expect(cls).toContain("-translate-x-1/2");
        expect(cls).not.toMatch(/\bright-0\b/);
        expect(cls).not.toMatch(/\bleft-0\b/);
      }
    }
  }
});

/** Thinned labels: the first shown date stays inside the left edge, the rest are right-aligned. */
function expectThinned(n: number, columns: number[]) {
  for (const chart of labels(n)) {
    expect(shownColumns(chart)).toEqual(columns);
    for (const i of columns) {
      const cls = chart[i] ?? "";
      expect(cls).toContain(i === 0 ? "left-0" : "right-0");
      expect(cls).not.toContain("-translate-x-1/2");
    }
  }
}

it("labels every third week with 13 weeks, the first one kept at the left edge", () => {
  expectThinned(13, [0, 3, 6, 9, 12]);
});

it("labels every third week with 14 weeks, all right-aligned", () => {
  expectThinned(14, [1, 4, 7, 10, 13]);
});

it("labels every second week with 9 weeks, the first one kept at the left edge", () => {
  expectThinned(9, [0, 2, 4, 6, 8]);
});
