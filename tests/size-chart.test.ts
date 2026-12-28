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
  // The legend also says "Median", so look only at the size's own row.
  const row = html.split("<li").find((li) => li.includes(">3<span")) ?? "";
  expect(row).toContain("No data");
  expect(row).not.toContain("Median");
  expect(row).not.toContain("median");
  expect(row).not.toContain("–");
  expect(row).not.toContain("finished");
});
