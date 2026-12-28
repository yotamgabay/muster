import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("phone layout", () => {
  it("lets the top bar wrap on a narrow window, so nothing is clipped or pushes the page sideways", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).toContain("flex flex-wrap items-center gap-x-3 min-h-14");
    expect(layout).toContain("ml-auto flex flex-wrap items-center justify-end");
  });

  it("puts the tabs on their own row below lg and lets them share the width", () => {
    const nav = read("../src/components/nav.tsx");
    expect(nav).toContain("max-lg:order-last");
    expect(nav).toContain("max-lg:flex-auto");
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
