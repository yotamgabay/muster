import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("phone layout", () => {
  it("stacks the sidebar above the page below 901px, and sets it beside the page from there", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).toContain("min-[901px]:flex-row");
    expect(layout).toContain("min-[901px]:w-[216px]");
  });

  it("wraps the nav links below 900px, so the Ask Shlomi row is not clipped or scrolled away", () => {
    const nav = read("../src/components/nav.tsx");
    expect(nav).toContain("max-[900px]:flex-wrap");
    expect(nav).not.toContain("overflow-x-auto");
  });

  it("stacks Today's list above the open item below 900px, with no side border", () => {
    expect(read("../src/app/page.tsx")).toContain("max-[900px]:flex-col");
    expect(read("../src/app/today.tsx")).toContain("max-[900px]:w-full max-[900px]:border-0");
  });
});
