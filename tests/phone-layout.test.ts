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

  it("puts the right column beside the main one from xl", () => {
    expect(read("../src/app/page.tsx")).toContain("xl:grid-cols-[");
  });

  it("lets the Today table scroll inside its own box, and orders the table before the sprint and the Away card", () => {
    const page = read("../src/app/page.tsx");
    const today = read("../src/app/today.tsx");
    expect(today).toContain("overflow-x-auto");
    const table = page.indexOf("<TodayTable");
    const sprint = page.indexOf("No sprint is running");
    const away = page.indexOf("<AwayCard");
    expect(table).toBeGreaterThan(-1);
    expect(table).toBeLessThan(sprint);
    expect(sprint).toBeLessThan(away);
  });
});
