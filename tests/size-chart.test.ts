import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SizeChart } from "@/components/charts";

it("says No data for a size with no finished, timed tickets", () => {
  const html = renderToStaticMarkup(
    createElement(SizeChart, {
      unit: "days",
      rows: [{ points: 3, cycle: { n: 0, median: null, p85: null } }],
    }),
  );
  const row = html.split("<li").find((li) => li.includes(">3<span")) ?? "";
  expect(row).toContain("No data");
  expect(row).not.toContain("Median");
  expect(row).not.toContain("median");
  expect(row).not.toContain("–");
  expect(row).not.toContain("finished");
});

it("hides the legend when every size has no finished, timed tickets", () => {
  const html = renderToStaticMarkup(
    createElement(SizeChart, {
      unit: "days",
      rows: [
        { points: 1, cycle: { n: 0, median: null, p85: null } },
        { points: 3, cycle: { n: 0, median: null, p85: null } },
      ],
    }),
  );
  expect(html).not.toContain("85th percentile");
  expect(html).not.toContain("Median");
  expect(html.split("No data").length - 1).toBe(2);
});

it("shows the legend when some size has a cycle time", () => {
  const html = renderToStaticMarkup(
    createElement(SizeChart, {
      unit: "days",
      rows: [
        { points: 1, cycle: { n: 0, median: null, p85: null } },
        { points: 3, cycle: { n: 2, median: 1.5, p85: 2 } },
      ],
    }),
  );
  expect(html).toContain("Median");
  expect(html).toContain("85th percentile");
  expect(html).toContain("No data");
  expect(html).toContain("(only 2 timed)");
});

it("shows the legend when every size has a cycle time", () => {
  const html = renderToStaticMarkup(
    createElement(SizeChart, {
      unit: "days",
      rows: [{ points: 3, cycle: { n: 2, median: 1.5, p85: 2 } }],
    }),
  );
  expect(html).toContain("85th percentile");
});
