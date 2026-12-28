import { describe, expect, it } from "vitest";
import { findWhen } from "@/lib/when";

// 2 March 2026 is a Monday.
const MON = "2026-03-02";
const none = { day: null, dayFrom: "", time: null, timeFrom: "" };

describe("findWhen: days", () => {
  it.each([
    ["Call Dana on 5 January", "2027-01-05", "5 January"],
    ["send it by Jan 5th", "2027-01-05", "Jan 5th"],
    ["January 5 2026 review", "2026-01-05", "January 5 2026"],
    ["ship on 2026-04-10", "2026-04-10", "2026-04-10"],
    ["by 10/4", "2026-04-10", "10/4"],
    ["by 10.4.2026", "2026-04-10", "10.4.2026"],
    ["ready on Thursday", "2026-03-05", "Thursday"],
    ["next Thursday", "2026-03-05", "next Thursday"],
    ["Monday demo", "2026-03-09", "Monday"],
    ["tomorrow", "2026-03-03", "tomorrow"],
    ["the day after tomorrow", "2026-03-04", "day after tomorrow"],
    ["today", "2026-03-02", "today"],
    ["ביום חמישי", "2026-03-05", "ביום חמישי"],
    ["יום חמישי", "2026-03-05", "יום חמישי"],
    ["5 בינואר", "2027-01-05", "5 בינואר"],
    ["5 בינואר 2028", "2028-01-05", "5 בינואר 2028"],
    ["by 3.12.2026", "2026-12-03", "3.12.2026"],
    ["מחר", "2026-03-03", "מחר"],
    ["מחרתיים", "2026-03-04", "מחרתיים"],
    ["היום", "2026-03-02", "היום"],
  ])("reads %j as %s", (text, day, from) => {
    expect(findWhen(text, MON)).toEqual({ ...none, day, dayFrom: from });
  });

  it.each([
    "Send it next week",
    "בשבוע הבא",
    "by 31/2",
    "tomorrow or Thursday",
    "5 January and 6 January",
    "the 3rd of May on 2 June",
    "v1.2.3 ships",
    "3.12.1 release", // a day, a month and a stray digit: not 3 January
    "1.10.2 release",
    "24/7 support",
    "שלישי הבא", // a bare ordinal is not a day in Hebrew
  ])("settles no day in %j", (text) => {
    expect(findWhen(text, MON).day).toBeNull();
    expect(findWhen(text, MON).dayFrom).toBe("");
  });
});

describe("findWhen: times", () => {
  it.each([
    ["at 15:00", "15:00", "at 15:00"],
    ["at 3pm", "15:00", "3pm"],
    ["3:30 pm", "15:30", "3:30 pm"],
    ["12am", "00:00", "12am"],
    ["12 pm", "12:00", "12 pm"],
    ["09:30 sync", "09:30", "09:30"],
    ["בשעה 15", "15:00", "בשעה 15"],
    ["ב-15:00", "15:00", "ב-15:00"],
    ["at 10:00", "10:00", "at 10:00"],
    ["ב-10:00", "10:00", "ב-10:00"],
    ["בשעה 9:30", "09:30", "בשעה 9:30"],
  ])("reads %j as %s", (text, time, from) => {
    expect(findWhen(text, MON)).toEqual({ ...none, time, timeFrom: from });
  });

  it.each(["at 9", "בשעה 9", "ב-15", "1:30 sync", "25:00", "10:00 or 15:00", "9 am or 3 pm"])(
    "settles no time in %j",
    (text) => {
      expect(findWhen(text, MON).time).toBeNull();
      expect(findWhen(text, MON).timeFrom).toBe("");
    },
  );
});

describe("findWhen: day and time together", () => {
  it("reads a Hebrew day and a time", () => {
    expect(findWhen("מחר ב-15:00 לסיים", MON)).toEqual({
      day: "2026-03-03",
      dayFrom: "מחר",
      time: "15:00",
      timeFrom: "ב-15:00",
    });
  });

  it("reads an English date and time as one reading each", () => {
    expect(findWhen("Review on 5 January at 10am", MON)).toEqual({
      day: "2027-01-05",
      dayFrom: "5 January",
      time: "10:00",
      timeFrom: "10am",
    });
  });

  it("settles neither when there is nothing to read", () => {
    expect(findWhen("Fix the login bug", MON)).toEqual(none);
  });
});
