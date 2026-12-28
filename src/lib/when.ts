/**
 * Reads a day and a time out of a meeting's action item, in English or Hebrew. Pure: nothing is guessed. A field the
 * text does not settle is null, and the form asks the lead for it. `*From` is the words the reading came from.
 */
import { addDays, isDay, weekday } from "./dates";

export interface When {
  /** YYYY-MM-DD, or null when the text does not settle the day. */
  day: string | null;
  dayFrom: string;
  /** HH:MM, 24 hours, or null when the text does not settle the time. */
  time: string | null;
  timeFrom: string;
}

const EN_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const EN_MONTH =
  "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)(?![a-z])";
const EN_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const HE_MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];
/** Sunday first, as weekday() counts. */
const HE_DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

/** A matched piece. `value` null = the words are there but do not settle it (invalid, unknown, or "next week"). */
interface Hit {
  value: string | null;
  text: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** 1 for January, from a full or short English month name. */
const enMonth = (word = "") => EN_MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;

/** Masks each match so a later pattern cannot read the same words again. Masking keeps the string's length. */
function take(s: string, re: RegExp, each: (m: RegExpMatchArray) => void): string {
  let out = s;
  for (const m of s.matchAll(re)) {
    each(m);
    const at = m.index ?? 0;
    out = out.slice(0, at) + " ".repeat(m[0].length) + out.slice(at + m[0].length);
  }
  return out;
}

/** The first such date on or after the meeting. A year that is given is taken as it is. */
function dateOf(meetingDay: string, dayOfMonth: number, month: number, year: string | undefined): string | null {
  if (year !== undefined) {
    const y = year.length === 2 ? 2000 + Number(year) : Number(year);
    const c = `${y}-${pad(month)}-${pad(dayOfMonth)}`;
    return isDay(c) ? c : null;
  }
  const start = Number(meetingDay.slice(0, 4));
  for (let k = 0; k < 9; k++) {
    const c = `${start + k}-${pad(month)}-${pad(dayOfMonth)}`;
    if (isDay(c) && c >= meetingDay) return c;
  }
  return null;
}

/** The first such weekday after the meeting: on a Thursday, "Thursday" means next week's. */
function firstAfter(meetingDay: string, weekdayNo: number): string {
  for (let k = 1; k <= 7; k++) {
    const d = addDays(meetingDay, k);
    if (weekday(d) === weekdayNo) return d;
  }
  return meetingDay;
}

/** One value, or null when the hits disagree or any of them is unsure. No hits is null too. */
function settle(hits: Hit[]): { value: string | null; from: string } {
  const values = new Set(hits.map((h) => h.value));
  if (!hits.length || values.has(null) || values.size !== 1) return { value: null, from: "" };
  return { value: [...values][0] ?? null, from: [...new Set(hits.map((h) => h.text))].join(", ") };
}

/** A 24-hour time within [lo, hi], or null. */
function clock(h: number, min: number, lo: number, hi: number): string | null {
  return h >= lo && h <= hi && min < 60 ? `${pad(h)}:${pad(min)}` : null;
}

export function findWhen(text: string, meetingDay: string): When {
  // "24/7" says always; it is not a date.
  let s = text.replace(/\b24\/7\b/gi, "     ");
  const days: Hit[] = [];
  const addDay = (value: string | null, t: string) => days.push({ value, text: t.trim() });

  // Dates: full ISO, then day first with . or /, then month names, then Hebrew month names.
  s = take(s, /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (m) => {
    const c = `${m[1]}-${m[2]}-${m[3]}`;
    addDay(isDay(c) ? c : null, m[0]);
  });
  // "1.2.3" and "v1.2" are version numbers, not dates.
  s = take(s, /(?<![\p{L}\d./])(\d{1,2})([./])(\d{1,2})(?!\d)(?:\2(\d{4}|\d{2})(?!\d)|(?![./]\d))/gu, (m) => {
    addDay(dateOf(meetingDay, Number(m[1]), Number(m[3]), m[4]), m[0]);
  });
  // "5 January", "5th of January 2026"
  const dayFirst = new RegExp(
    `(?<![\\p{L}\\d])(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${EN_MONTH}(?:,?\\s+(\\d{4})(?!\\d))?`,
    "giu",
  );
  s = take(s, dayFirst, (m) => {
    addDay(dateOf(meetingDay, Number(m[1]), enMonth(m[2]), m[3]), m[0]);
  });
  // "January 5", "Jan 5th, 2026"
  const monthFirst = new RegExp(
    `(?<![\\p{L}\\d])${EN_MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+(\\d{4})(?!\\d))?`,
    "giu",
  );
  s = take(s, monthFirst, (m) => {
    addDay(dateOf(meetingDay, Number(m[2]), enMonth(m[1]), m[3]), m[0]);
  });
  s = take(
    s,
    new RegExp(`(?<![\\p{L}\\d])(\\d{1,2})\\s+ב?(${HE_MONTHS.join("|")})(?!\\p{L})(?:,?\\s+(\\d{4})(?!\\d))?`, "gu"),
    (m) => {
      addDay(dateOf(meetingDay, Number(m[1]), HE_MONTHS.indexOf(m[2] ?? "") + 1, m[3]), m[0]);
    },
  );
  // Weekdays. In Hebrew the word יום is needed, so a bare ordinal is not a day.
  s = take(s, new RegExp(`(?<!\\p{L})ב?יום\\s+(${HE_DAYS.join("|")})(?!\\p{L})`, "gu"), (m) => {
    addDay(firstAfter(meetingDay, HE_DAYS.indexOf(m[1] ?? "")), m[0]);
  });
  s = take(s, new RegExp(`\\b(?:next\\s+)?(${EN_DAYS.join("|")})\\b`, "giu"), (m) => {
    addDay(firstAfter(meetingDay, EN_DAYS.indexOf(m[1]?.toLowerCase() ?? "")), m[0]);
  });
  // Relative days. The longer phrase goes first, so "tomorrow" cannot take "day after tomorrow".
  s = take(s, /\bday after tomorrow\b|(?<!\p{L})מחרתיים(?!\p{L})/giu, (m) => addDay(addDays(meetingDay, 2), m[0]));
  s = take(s, /\btomorrow\b|(?<!\p{L})מחר(?!\p{L})/giu, (m) => addDay(addDays(meetingDay, 1), m[0]));
  s = take(s, /\btoday\b|(?<!\p{L})היום(?!\p{L})/giu, (m) => addDay(meetingDay, m[0]));
  // "next week" names no day.
  s = take(s, /\bnext week\b|(?<!\p{L})בשבוע\s+הבא(?!\p{L})/giu, (m) => addDay(null, m[0]));
  const day = settle(days);

  // Times, masked as they are read.
  const times: Hit[] = [];
  const addTime = (value: string | null, t: string) => times.push({ value, text: t.trim() });
  s = take(s, /(?<![\p{L}\d:./])(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?!\p{L})/giu, (m) => {
    const h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    // 12 am is midnight, 12 pm is noon.
    const hour = (h % 12) + (/^p/i.test(m[3] ?? "") ? 12 : 0);
    addTime(h >= 1 && h <= 12 ? clock(hour, min, 0, 23) : null, m[0]);
  });
  // "בשעה 15", "בשעה 9:30", "at 15" and "at 10:00" are 24-hour times. Twelve or less without minutes, as in "at 9", is
  // not settled. "ב-" needs the minutes: "ב-15" usually means the 15th of the month.
  s = take(s, /(?<!\p{L})בשעה\s*(\d{1,2})(?::(\d{2}))?(?!\d)/gu, (m) =>
    addTime(clock(Number(m[1]), Number(m[2] ?? 0), m[2] ? 7 : 13, 23), m[0]),
  );
  s = take(s, /(?<!\p{L})ב-(\d{1,2}):(\d{2})(?!\d)/gu, (m) => addTime(clock(Number(m[1]), Number(m[2]), 7, 23), m[0]));
  s = take(s, /(?<![A-Za-z\d])at\s+(\d{1,2})(?::(\d{2}))?(?![\d:])/gi, (m) =>
    addTime(clock(Number(m[1]), Number(m[2] ?? 0), m[2] ? 7 : 13, 23), m[0]),
  );
  // HH:MM from 07 to 23 is read as it is. Any other HH:MM is not settled.
  s = take(s, /(?<![\p{L}\d:./])(\d{1,2}):(\d{2})(?!\d)/gu, (m) =>
    addTime(clock(Number(m[1]), Number(m[2]), 7, 23), m[0]),
  );
  const time = settle(times);

  return {
    day: day.value,
    dayFrom: day.value ? day.from : "",
    time: time.value,
    timeFrom: time.value ? time.from : "",
  };
}
