import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** A physical left or right class: margin, padding, position, alignment, float, border or corner, in any variant. */
const PHYSICAL =
  /(?:^|[\s"'`{:!(\[])(?:[a-z-]+:)*(?:-?(?:ml|mr|pl|pr)-|-?(?:left|right)-|text-(?:left|right)\b|float-right\b|border-[lr](?:-|\b)|rounded-[lr](?:-|\b)|rtl:(?:ml|mr))/;

/** Lines that stay physical on purpose: the date labels of the column charts, the trend plot's label, the sticky name column of roll-call. */
const KEPT_LINES = [/dateAlign/, /sticky left-0/, /bottom-0\.5 left-0 text-xs/];
/** Whole files that stay physical: the replay timeline is left to right by design (time runs that way). */
const KEPT_FILES = ["app/meetings/[id]/replay.tsx"];

const files = (dir: URL): string[] =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => f.replaceAll("\\", "/"));

describe("logical CSS in src/**/*.tsx", () => {
  it("has no physical left or right class outside the allowlist", () => {
    const root = new URL("../src/", import.meta.url);
    const found: string[] = [];
    for (const rel of files(root)) {
      if (KEPT_FILES.includes(rel)) continue;
      const lines = readFileSync(new URL(rel, root), "utf8").split("\n");
      lines.forEach((line, i) => {
        const trimmed = line.trim();
        // Comments may name a direction in words ("right-aligned"); only code and class names count.
        if (/^(\/\/|\/\*|\{\/\*|\*)/.test(trimmed)) return;
        if (!PHYSICAL.test(line)) return;
        if (KEPT_LINES.some((k) => k.test(line))) return;
        found.push(`${rel}:${i + 1}: ${trimmed}`);
      });
    }
    expect(found).toEqual([]);
  });

  it("keeps the allowlisted lines where they are", () => {
    const charts = readFileSync(new URL("../src/components/charts.tsx", import.meta.url), "utf8");
    expect(charts).toContain("dateAlign");
    const roll = readFileSync(new URL("../src/app/presence/roll-call.tsx", import.meta.url), "utf8");
    expect(roll).toContain("sticky left-0");
    const trend = readFileSync(new URL("../src/components/trend-chart.tsx", import.meta.url), "utf8");
    expect(trend).toContain("bottom-0.5 left-0 text-xs");
  });
});
