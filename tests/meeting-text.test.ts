import { describe, expect, it } from "vitest";
import { dirOf, places, timeLeft } from "@/app/meetings/shared";

describe("reading direction", () => {
  it("follows the language of the sentence, not its first word", () => {
    expect(dirOf("ORB-412 מפוצל לשלוש משימות.")).toBe("rtl");
    expect(dirOf("לעשות restart ל-staging אחרי deployment")).toBe("rtl");
    expect(dirOf("Ask נועה about the staging alert before Thursday")).toBe("ltr");
    expect(dirOf("12:30")).toBe("ltr");
    expect(dirOf("")).toBe("ltr");
  });
});

describe("finding words", () => {
  it("gives every place, whatever the case, and none for nothing", () => {
    expect(places("Staging fell. STAGING!", "staging")).toEqual([
      [0, 7],
      [14, 21],
    ]);
    expect(places("ה-staging נפל", "נפל")).toEqual([[10, 13]]);
    expect(places("aaaa", "aa")).toHaveLength(2);
    expect(places("text", "")).toEqual([]);
  });
});

describe("time left", () => {
  it("waits for enough progress, then goes by the pace so far", () => {
    const first = { at: 0, share: 0.1 };
    expect(timeLeft(first, { at: 5000, share: 0.5 })).toBeNull();
    expect(timeLeft(first, { at: 60_000, share: 0.11 })).toBeNull();
    expect(timeLeft(first, { at: 40_000, share: 0.5 })).toBeCloseTo(50);
  });
});
