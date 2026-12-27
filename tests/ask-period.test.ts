import { describe, expect, it } from "vitest";
import { periodPhrase } from "@/lib/ask-period";

/** A fixed day in December 2026: months are counted back from it. */
const TODAY = "2026-12-27";
const sept = { from: "2026-09-01", to: null };
const oct = { from: "2026-10-01", to: "2026-10-31" };

describe("periodPhrase", () => {
  it.each([
    ["since September", sept],
    ["from 1 Sep", sept],
    ["from September until now", sept],
    ["from 1 Sep to 1 Oct", { from: "2026-09-01", to: "2026-10-01" }],
    ["in October", oct],
    ["in December", { from: "2026-12-01", to: "2026-12-27" }],
    ["since March", { from: "2026-03-01", to: null }],
    ["since 30 Dec", { from: "2025-12-30", to: null }],
    ["last 6 weeks", { from: "2026-11-16", to: null }],
    ["last 10 days", { from: "2026-12-18", to: null }],
    ["last 3 months", { from: "2026-09-28", to: null }],
    ["last week", { from: "2026-12-21", to: null }],
    ["yesterday", { from: "2026-12-26", to: "2026-12-26" }],
    ["on 26 Dec", { from: "2026-12-26", to: "2026-12-26" }],
    ["in the last 90 days", "d90"],
    ["last 30 days", "d30"],
    ["last 5 working days", "d5"],
    ["last 10 working days", "d10"],
    ["today", "today"],
    ["in the sprint", "sprint"],
  ])("reads %j", (text, period) => {
    expect(periodPhrase(text, TODAY)?.period).toEqual(period);
  });

  it.each([
    ["מאז ספטמבר", sept],
    ["מ-1 בספטמבר", sept],
    ["מ-1 בספטמבר עד היום", sept],
    ["מספטמבר ועד היום", sept],
    ["מספטמבר ועד עכשיו", sept],
    ["מאז ספטמבר עד היום", sept],
    ["באוקטובר", oct],
    ["ב-6 השבועות האחרונים", { from: "2026-11-16", to: null }],
    ["ב-90 הימים האחרונים", "d90"],
    ["היום", "today"],
    ["אתמול", { from: "2026-12-26", to: "2026-12-26" }],
    ["בספרינט", "sprint"],
  ])("reads the Hebrew %j", (text, period) => {
    expect(periodPhrase(text, TODAY)?.period).toEqual(period);
  });

  it("does not take 'until today' or 'עד היום' as today", () => {
    expect(periodPhrase("until today", TODAY)).toBeNull();
    expect(periodPhrase("עד היום", TODAY)).toBeNull();
    expect(periodPhrase("from September until today", TODAY)?.period).toEqual(sept);
  });

  it("does not take a month word alone: 'may' needs since, from or in before it", () => {
    expect(periodPhrase("may I see Ana", TODAY)).toBeNull();
    expect(periodPhrase("in May", TODAY)?.period).toEqual({ from: "2026-05-01", to: "2026-05-31" });
    expect(periodPhrase("on December", TODAY)).toBeNull();
  });

  it("gives back the sentence without the phrase", () => {
    const got = periodPhrase("what is Ana's longest task from September until now", TODAY);
    expect(got?.rest.trim()).toBe("what is ana's longest task");
  });

  it("reads nothing it cannot count: a day that does not exist, or working days that are not 5 or 10", () => {
    expect(periodPhrase("since 31 Feb", TODAY)).toBeNull();
    expect(periodPhrase("last 7 working days", TODAY)).toBeNull();
    expect(periodPhrase("what is Ana doing", TODAY)).toBeNull();
  });
});
