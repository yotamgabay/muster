import { addDays, fromDay, weekday } from "./dates";
import type { Holiday } from "./types";

/** A day of the Israeli calendar. `off` days count as holidays; the others only get a name. */
export interface HebrewDay extends Holiday {
  off: boolean;
}

const FIRST_YEAR = 2000;
const LAST_YEAR = 2100;
const HEBREW = new Intl.DateTimeFormat("en-u-ca-hebrew", { day: "numeric", month: "long" });
/** Shift for 5 Iyar by weekday (0 = Sunday): Friday, Saturday and Monday move. */
const INDEPENDENCE_MOVE: Partial<Record<number, number>> = { 1: 1, 5: -1, 6: -2 };
/** Shift for 27 Nisan by weekday: Friday and Sunday move. */
const HOLOCAUST_MOVE: Partial<Record<number, number>> = { 0: 1, 5: -1 };

let table: HebrewDay[] | null = null;

/** Every named day from 2000 to 2100, one per day and sorted. Built on first use, then kept. */
export function hebrewHolidays(): HebrewDay[] {
  if (!table) {
    const byDay = new Map<string, HebrewDay>();
    for (let y = FIRST_YEAR; y <= LAST_YEAR; y++) for (const h of yearOf(y)) byDay.set(h.day, h);
    table = [...byDay.values()].sort(compareDay);
  }
  return table;
}

/** The manual holidays plus the days off from the Hebrew calendar. A manual holiday keeps its own name. */
export function withHebrewHolidays(manual: Holiday[]): Holiday[] {
  const taken = new Set(manual.map((h) => h.day));
  const computed = hebrewHolidays()
    .filter((h) => h.off && !taken.has(h.day))
    .map(({ day, name }) => ({ day, name }));
  return [...manual, ...computed].sort(compareDay);
}

const compareDay = (a: Holiday, b: Holiday) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0);

/** The Hebrew day number and month name of a local day. */
function hebrewOf(day: string): { num: number; month: string } {
  const parts = HEBREW.formatToParts(fromDay(day));
  return {
    num: Number(parts.find((p) => p.type === "day")?.value),
    month: parts.find((p) => p.type === "month")?.value ?? "",
  };
}

/** The first day from `start` on which it is `num` of the Hebrew month `month`. */
function find(start: string, month: string, num: number): string {
  let day = start;
  for (let steps = 0; steps < 60; steps++) {
    const h = hebrewOf(day);
    if (h.num === num && h.month === month) return day;
    day = addDays(day, 1);
  }
  throw new Error(`${num} ${month} not found after ${start}`);
}

/** The named days that fall in Gregorian year `y`. Each is a fixed offset from one of three anchors. */
function yearOf(y: number): HebrewDay[] {
  const rosh = find(`${y}-09-01`, "Tishri", 1);
  const pesach = find(`${y}-03-20`, "Nisan", 15);
  const hanukkah = find(`${y}-11-20`, "Kislev", 25);
  const out: HebrewDay[] = [];
  const at = (start: string, n: number, name: string, off: boolean) =>
    out.push({ day: addDays(start, n), name, off });

  at(rosh, 0, "Rosh Hashana", true);
  at(rosh, 1, "Rosh Hashana", true);
  at(rosh, 9, "Yom Kippur", true);
  at(rosh, 14, "Sukkot", true);
  at(rosh, 21, "Simchat Torah", true);
  at(pesach, 0, "Passover", true);
  at(pesach, 6, "Last day of Passover", true);
  at(pesach, 50, "Shavuot", true);

  at(rosh, -1, "Eve of Rosh Hashana", false);
  at(rosh, 8, "Eve of Yom Kippur", false);
  at(rosh, 13, "Eve of Sukkot", false);
  for (let n = 15; n <= 20; n++) at(rosh, n, "Sukkot (intermediate days)", false);
  at(pesach, -30, "Purim", false);
  at(pesach, -1, "Eve of Passover", false);
  for (let n = 1; n <= 5; n++) at(pesach, n, "Passover (intermediate days)", false);
  at(pesach, 49, "Eve of Shavuot", false);
  for (let n = 0; n <= 7; n++) at(hanukkah, n, "Hanukkah", false);

  const fifthIyar = addDays(pesach, 20);
  const independence = addDays(fifthIyar, INDEPENDENCE_MOVE[weekday(fifthIyar)] ?? 0);
  out.push({ day: independence, name: "Independence Day", off: true });
  out.push({ day: addDays(independence, -1), name: "Memorial Day", off: false });

  const twentySevenNisan = addDays(pesach, 12);
  out.push({
    day: addDays(twentySevenNisan, HOLOCAUST_MOVE[weekday(twentySevenNisan)] ?? 0),
    name: "Holocaust Remembrance Day",
    off: false,
  });
  return out;
}
