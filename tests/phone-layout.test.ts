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

  it("shows tiles three across and puts Needs you first below lg", () => {
    const page = read("../src/app/page.tsx");
    expect(page).toContain("grid-cols-3");
    expect(page).toContain("max-lg:order-first");
    expect(page).not.toContain("grid-cols-2 gap-2");
  });
});
