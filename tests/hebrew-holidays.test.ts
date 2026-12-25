import { expect, it } from "vitest";
import { type Day, namedDays } from "@/app/presence/cells";
import { dayRange } from "@/lib/dates";
import { hebrewHolidays, withHebrewHolidays } from "@/lib/hebrew-holidays";

const named = new Map(hebrewHolidays().map((h) => [h.day, h]));
const at = (day: string) => named.get(day);

it("marks the days off", () => {
  for (const day of [
    "2026-09-12",
    "2026-09-13",
    "2026-09-21",
    "2026-09-26",
    "2026-10-03",
    "2027-04-22",
    "2027-04-28",
    "2027-05-12",
    "2027-06-11",
  ])
    expect(at(day)?.off, day).toBe(true);
});

it("labels the working days", () => {
  for (const [day, name] of [
    ["2026-03-03", "Purim"],
    ["2027-03-23", "Purim"],
    ["2027-05-11", "Memorial Day"],
    ["2027-05-04", "Holocaust Remembrance Day"],
    ["2026-09-11", "Eve of Rosh Hashana"],
    ["2026-09-20", "Eve of Yom Kippur"],
    ["2026-09-25", "Eve of Sukkot"],
    ["2027-04-21", "Eve of Passover"],
    ["2027-06-10", "Eve of Shavuot"],
  ] as const)
    expect(at(day), day).toEqual({ day, name, off: false });
  for (const day of dayRange("2026-09-27", "2026-10-02"))
    expect(at(day), day).toEqual({ day, name: "Sukkot (intermediate days)", off: false });
  for (const day of dayRange("2027-04-23", "2027-04-27"))
    expect(at(day), day).toEqual({ day, name: "Passover (intermediate days)", off: false });
});

it("covers Hanukkah exactly, from 5 to 12 December 2026", () => {
  for (const day of dayRange("2026-12-05", "2026-12-12"))
    expect(at(day), day).toEqual({ day, name: "Hanukkah", off: false });
  expect(at("2026-12-04")?.name).not.toBe("Hanukkah");
  expect(at("2026-12-13")?.name).not.toBe("Hanukkah");
});

it("moves Independence Day and Holocaust Remembrance Day off Fridays, Saturdays, Sundays and Mondays", () => {
  expect(at("2022-05-05")).toEqual({ day: "2022-05-05", name: "Independence Day", off: true });
  expect(at("2022-05-06")?.name).not.toBe("Independence Day");
  expect(at("2025-05-01")).toEqual({ day: "2025-05-01", name: "Independence Day", off: true });
  expect(at("2024-05-14")).toEqual({ day: "2024-05-14", name: "Independence Day", off: true });
  expect(at("2025-04-24")).toEqual({ day: "2025-04-24", name: "Holocaust Remembrance Day", off: false });
  expect(at("2024-05-06")).toEqual({ day: "2024-05-06", name: "Holocaust Remembrance Day", off: false });
});

it("names each day once, in order", () => {
  const list = hebrewHolidays();
  // 36 named days a year, 2000 to 2100. A day claimed twice would make the list shorter.
  expect(list).toHaveLength(36 * 101);
  const days = list.map((h) => h.day);
  expect(days).toEqual([...days].sort());
});

it("adds only the days off to the manual holidays, keeping a manual name", () => {
  const out = withHebrewHolidays([{ day: "2026-09-21", name: "Office closed" }]);
  expect(out.filter((h) => h.day === "2026-09-21")).toEqual([{ day: "2026-09-21", name: "Office closed" }]);
  expect(out.find((h) => h.day === "2026-09-12")).toEqual({ day: "2026-09-12", name: "Rosh Hashana" });
  expect(out.some((h) => h.day === "2026-12-05")).toBe(false);
  const days = out.map((h) => h.day);
  expect(days).toEqual([...days].sort());
});

const day = (d: string, holiday: string | null = null, label: string | null = null): Day => ({
  day: d,
  num: Number(d.slice(8)),
  initial: "",
  long: d,
  working: holiday === null,
  holiday,
  label,
  today: false,
});

it("merges a run of one name and keeps days off apart from labels", () => {
  expect(
    namedDays([
      day("2026-12-05", null, "Hanukkah"),
      day("2026-12-06", null, "Hanukkah"),
      day("2026-12-07", null, "Hanukkah"),
      day("2026-12-08"),
      day("2026-09-12", "Rosh Hashana"),
      day("2026-09-13", "Rosh Hashana"),
    ]),
  ).toEqual([
    { from: "2026-12-05", to: "2026-12-07", name: "Hanukkah", off: false },
    { from: "2026-09-12", to: "2026-09-13", name: "Rosh Hashana", off: true },
  ]);
});

it("keeps an off day and a label next to it as two runs", () => {
  expect(namedDays([day("2026-09-20", null, "Eve of Yom Kippur"), day("2026-09-21", "Yom Kippur")])).toEqual([
    { from: "2026-09-20", to: "2026-09-20", name: "Eve of Yom Kippur", off: false },
    { from: "2026-09-21", to: "2026-09-21", name: "Yom Kippur", off: true },
  ]);
});

it("returns nothing for a month without names", () => {
  expect(namedDays(dayRange("2026-07-01", "2026-07-31").map((d) => day(d)))).toEqual([]);
});
