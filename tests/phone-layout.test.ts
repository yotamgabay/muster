import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("phone layout", () => {
  it("keeps the logo and the theme switch on one row below lg", () => {
    expect(read("../src/app/layout.tsx")).toContain("lg:flex-nowrap");
  });

  it("puts the tabs on their own row below lg and lets them share the width", () => {
    const nav = read("../src/components/nav.tsx");
    expect(nav).toContain("max-lg:order-last");
    expect(nav).toContain("max-lg:flex-auto");
  });

  it("puts the right column beside the main one from xl, and the cards two across below sm", () => {
    const page = read("../src/app/page.tsx");
    expect(page).toContain("xl:grid-cols-[");
    expect(read("../src/app/today.tsx")).toContain("grid-cols-2");
  });

  it("lets the team table scroll inside its own box, and orders attention, team, then the right column", () => {
    const page = read("../src/app/page.tsx");
    const today = read("../src/app/today.tsx");
    expect(today).toContain("overflow-x-auto");
    const attention = page.indexOf("<AttentionList");
    const team = page.indexOf("<TeamTable");
    const right = page.indexOf("Plan next");
    expect(attention).toBeGreaterThan(-1);
    expect(attention).toBeLessThan(team);
    expect(team).toBeLessThan(right);
  });
});
