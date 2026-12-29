/** The day a task is due, from the words a meeting said for it. Only the phrases listed here count; anything else is no day. */
import { addDays, isDay, weekday } from "../dates";

/** The words as compared: lowercase, no trailing punctuation, and no leading word that only says when ("by", "on"...). */
export function dueWords(words: string): string {
  return words
    .toLowerCase()
    .replace(/[.!?,;:]+$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(by|on|until|before|this|עד)\s+/, "")
    .replace(/^ל(?=יום |מחר)/, "")
    .replace(/^ב(?=יום |מחר)/, "");
}

const WEEKDAYS = new Map<string, number>(
  Object.entries({
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
    ראשון: 0,
    שני: 1,
    שלישי: 2,
    רביעי: 3,
    חמישי: 4,
    שישי: 5,
    שבת: 6,
  }),
);
const MONTHS = new Map<string, number>(
  Object.entries({
    january: 1,
    february: 2,
    march: 3,
    april: 4,
    may: 5,
    june: 6,
    july: 7,
    august: 8,
    september: 9,
    october: 10,
    november: 11,
    december: 12,
    ינואר: 1,
    פברואר: 2,
    מרץ: 3,
    אפריל: 4,
    מאי: 5,
    יוני: 6,
    יולי: 7,
    אוגוסט: 8,
    ספטמבר: 9,
    אוקטובר: 10,
    נובמבר: 11,
    דצמבר: 12,
  }),
);
const COUNTS = new Map<string, number>(Object.entries({ a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 }));

/** The date of a day and month in the meeting's year, or in the next year when that day has passed. Null when no such day. */
function dateOf(day: string, month: number, date: number): string | null {
  const year = Number(day.slice(0, 4));
  const at = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
  const thisYear = at(year);
  if (!isDay(thisYear)) return null;
  if (thisYear >= day) return thisYear;
  const next = at(year + 1);
  return isDay(next) ? next : null;
}

/**
 * The due day for words said about a task, counted from the meeting's day. Null for any words not recognised here:
 * "next week", "soon", "5/1" and a bare hour are not a day.
 */
export function resolveDue(words: string, day: string): string | null {
  const s = dueWords(words);
  if (!s) return null;
  // isDay is a type guard, so a false answer would narrow s to never: the shape is tested here, and isDay checks the date.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isDay(s) ? s : null;
  if (["today", "tonight", "end of day", "היום", "סוף היום"].includes(s)) return day;
  if (["tomorrow", "מחר"].includes(s)) return addDays(day, 1);
  if (["day after tomorrow", "מחרתיים"].includes(s)) return addDays(day, 2);
  if (s === "בעוד שבוע") return addDays(day, 7);
  if (s === "בעוד יומיים") return addDays(day, 2);
  if (s === "בעוד שבועיים") return addDays(day, 14);

  const weekDay = WEEKDAYS.get(s) ?? WEEKDAYS.get(s.replace(/^יום /, ""));
  if (weekDay !== undefined) {
    // The next one strictly after the meeting's day: the same weekday is a week on.
    const ahead = (weekDay - weekday(day) + 7) % 7 || 7;
    return addDays(day, ahead);
  }

  const span =
    /^in (\d+|a|an|one|two|three|four|five) (day|days|week|weeks)$/.exec(s) ?? /^בעוד (\d+) (ימים|שבועות)$/.exec(s);
  if (span) {
    const [, amount = "", unit = ""] = span;
    const count = /^\d+$/.test(amount) ? Number(amount) : (COUNTS.get(amount) ?? 0);
    const weeks = unit.startsWith("week") || unit === "שבועות";
    return count ? addDays(day, count * (weeks ? 7 : 1)) : null;
  }

  // "5 January", "January 5th", "5 בינואר": the day comes first or second, the month the other way round.
  const named =
    /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+|ב?[א-ת]+)$/.exec(s) ?? /^([a-z]+|ב?[א-ת]+) (\d{1,2})(?:st|nd|rd|th)?$/.exec(s);
  if (named) {
    const [, first = "", second = ""] = named;
    const [dateText, monthText] = /^\d/.test(first) ? [first, second] : [second, first];
    const month = MONTHS.get(monthText) ?? MONTHS.get(monthText.replace(/^ב/, ""));
    return month ? dateOf(day, month, Number(dateText)) : null;
  }
  return null;
}
