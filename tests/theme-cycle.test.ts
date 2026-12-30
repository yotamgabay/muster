import { describe, expect, it } from "vitest";
import { nextTheme } from "@/lib/theme";

describe("nextTheme", () => {
  it("cycles light, dark, auto, then light again", () => {
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("system");
    expect(nextTheme("system")).toBe("light");
  });
});
