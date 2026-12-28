import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { WeeklyTrend } from "@/components/charts";
import { addDays, formatDay } from "@/lib/dates";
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

/**
 * Renders two weeks (the first always has finished work) and returns, for the second week, the hover title
 * and screen reader text of the work chart and the cycle chart, plus the visible figure of the work chart.
 */
function texts(week: Partial<WeekPoint>, unit: "days" | "tickets") {
  const points: WeekPoint[] = [
    { weekStart: "2026-01-05", issues: 1, points: 1, medianCycle: 1 },
    { weekStart: "2026-01-12", issues: 9, points: 9, medianCycle: 2, ...week },
  ];
  const html = renderToStaticMarkup(createElement(WeeklyTrend, { points, unit }));
  const [work = "", cycle = ""] = html.split("<ol").slice(1);
  const pick = (ol: string, re: RegExp) => [...ol.matchAll(re)].map((m) => m[1]).slice(1);
  return {
    workTitle: pick(work, /<li title="([^"]*)"/g),
    workSr: pick(work, /<span class="sr-only">([^<]*)</g),
    cycleTitle: pick(cycle, /<li title="([^"]*)"/g),
    cycleSr: pick(cycle, /<span class="sr-only">([^<]*)</g),
    figure: pick(work, /text-center text-xs tabular-nums text-dim[^"]*">([^<]*)</g),
  };
}

const prefix = `Week of ${formatDay(addDays("2026-01-05", 7))}: `;

it("says the ticket count once in the work chart when counting tickets", () => {
  const t = texts({ issues: 9, points: 9 }, "tickets");
  expect(t.workTitle).toEqual([`${prefix}9 tickets finished`]);
  expect(t.workSr).toEqual([`${prefix}9 tickets finished`]);
  expect(t.figure).toEqual(["9"]);
});

it("uses the singular for one ticket", () => {
  const t = texts({ issues: 1, points: 1 }, "tickets");
  expect(t.workTitle).toEqual([`${prefix}1 ticket finished`]);
  expect(t.workSr).toEqual([`${prefix}1 ticket finished`]);
});

it("reads zero tickets in a week with no finished work", () => {
  const t = texts({ issues: 0, points: 0, medianCycle: null }, "tickets");
  expect(t.workTitle).toEqual([`${prefix}0 tickets finished`]);
  expect(t.workSr).toEqual([`${prefix}0 tickets finished`]);
});

it("counts estimated days with the finished count when counting days", () => {
  const four = texts({ issues: 2, points: 4 }, "days");
  expect(four.workTitle).toEqual([`${prefix}4 estimated days, 2 finished`]);
  expect(four.workSr).toEqual([`${prefix}4 estimated days, 2 finished`]);
  const one = texts({ issues: 2, points: 1 }, "days");
  expect(one.workTitle).toEqual([`${prefix}1 estimated day, 2 finished`]);
  expect(one.workSr).toEqual([`${prefix}1 estimated day, 2 finished`]);
});

it("keeps the cycle chart text as it was", () => {
  for (const unit of ["tickets", "days"] as const) {
    const t = texts({ issues: 9, points: 9, medianCycle: 2 }, unit);
    expect(t.cycleTitle).toEqual([`${prefix}2.0 days median cycle, 9 finished`]);
    expect(t.cycleSr).toEqual([`${prefix}2.0 days median cycle, 9 finished`]);
  }
  const empty = texts({ issues: 0, points: 0, medianCycle: null }, "tickets");
  expect(empty.cycleTitle).toEqual([`${prefix}no finished work`]);
  expect(empty.cycleSr).toEqual([`${prefix}no finished work`]);
});

it("says finished tickets have no cycle time when none of them has one", () => {
  const t = texts({ issues: 3, points: 3, medianCycle: null }, "tickets");
  expect(t.cycleTitle).toEqual([`${prefix}no cycle time for the 3 finished`]);
  expect(t.cycleSr).toEqual([`${prefix}no cycle time for the 3 finished`]);
});
