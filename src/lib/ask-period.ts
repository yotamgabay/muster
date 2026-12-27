/**
 * A period written in a sentence: "since September", "from 1 Sep until now", "in October", "last 6 weeks", "yesterday",
 * and the Hebrew forms. Pure: the day comes in as `today` (YYYY-MM-DD). The sentence comes back without the phrase.
 */
import type { Period } from "./ask-panel";
import { addDays, isDay, toDay } from "./dates";

const EN_MONTHS: [string, number][] = [
  ["january", 1],
  ["february", 2],
  ["march", 3],
  ["april", 4],
  ["may", 5],
  ["june", 6],
  ["july", 7],
  ["august", 8],
  ["september", 9],
  ["october", 10],
  ["november", 11],
  ["december", 12],
  ["jan", 1],
  ["feb", 2],
  ["mar", 3],
  ["apr", 4],
  ["jun", 6],
  ["jul", 7],
  ["aug", 8],
  ["sept", 9],
  ["sep", 9],
  ["oct", 10],
  ["nov", 11],
  ["dec", 12],
];
const HE_MONTHS: [string, number][] = [
  ["ינואר", 1],
  ["פברואר", 2],
  ["מרץ", 3],
  ["אפריל", 4],
  ["מאי", 5],
  ["יוני", 6],
  ["יולי", 7],
  ["אוגוסט", 8],
  ["ספטמבר", 9],
  ["אוקטובר", 10],
  ["נובמבר", 11],
  ["דצמבר", 12],
];

/** Longest names first, so that "sept" is not cut to "sep". */
const alt = (names: string[]): string => [...names].sort((a, b) => b.length - a.length).join("|");
const EN = alt(EN_MONTHS.map(([n]) => n));
const HE = alt(HE_MONTHS.map(([n]) => n));
// A day in English: "1 Sep", "Sep 1", "1.9" or "1/9", or a month alone (only where a word before it says so).
const DATE_EN = `(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${EN})\\b|(?:${EN})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\d{1,2}[./]\\d{1,2}\\b|(?:${EN})\\b)`;
// A day in Hebrew: "1 בספטמבר", "1.9", or a month, with its ב (in) when there is one.
const DATE_HE = `(?:\\d{1,2}\\s+ב?(?:${HE})|\\d{1,2}[./]\\d{1,2}|ב?(?:${HE}))`;

const pad = (n: number): string => String(n).padStart(2, "0");
/** The last day of a month (month is 1 to 12). */
const lastDayOf = (y: number, m: number): string => toDay(new Date(y, m, 0));
const minDay = (a: string, b: string): string => (a < b ? a : b);

/** A day, or a whole month (d null), with its year: the latest such day or month that is not after today. */
interface Moment {
  y: number;
  m: number;
  d: number | null;
}

function momentOf(phrase: string, today: string): Moment | null {
  const text = phrase.toLowerCase();
  const y = Number(today.slice(0, 4));
  let m: number | undefined;
  let d: number | null = null;
  const numeric = /(\d{1,2})[./](\d{1,2})/.exec(text);
  if (numeric) {
    d = Number(numeric[1]);
    m = Number(numeric[2]);
  } else {
    const hit = [...EN_MONTHS, ...HE_MONTHS].find(([name]) => text.includes(name));
    if (!hit) return null;
    m = hit[1];
    const digits = /\d{1,2}/.exec(text);
    d = digits ? Number(digits[0]) : null;
  }
  if (m === undefined || m < 1 || m > 12) return null;
  if (d === null) {
    const first = `${y}-${pad(m)}-01`;
    return { y: first > today ? y - 1 : y, m, d: null };
  }
  const candidate = `${y}-${pad(m)}-${pad(d)}`;
  if (!isDay(candidate)) return null;
  return { y: candidate > today ? y - 1 : y, m, d };
}

/** The day a moment stands for: its day, or the first of its month. */
const dayOf = (mo: Moment): string => `${mo.y}-${pad(mo.m)}-${pad(mo.d ?? 1)}`;

/** From a day (or a month's first day) to a day, a month's last day, or open ("now"), when the end is not after the start. */
function span(fromText: string, toText: string | null, today: string): Period | null {
  const a = momentOf(fromText, today);
  if (!a) return null;
  const from = dayOf(a);
  if (toText === null) return { from, to: null };
  const b = momentOf(toText, today);
  if (!b) return null;
  const to = b.d === null ? minDay(lastDayOf(b.y, b.m), today) : dayOf(b);
  return from <= to ? { from, to } : null;
}

/** One whole month, up to today when it is the current one. */
function inMonth(text: string, today: string): Period | null {
  const mo = momentOf(text, today);
  if (!mo) return null;
  return { from: `${mo.y}-${pad(mo.m)}-01`, to: minDay(lastDayOf(mo.y, mo.m), today) };
}

/**
 * The last n units, today included. Days 30 and 90 and working days 5 and 10 are the fixed periods; other working-day
 * counts are not understood. Weeks are 7 days; months go back to the same day of the month (or its last day).
 */
function lastPeriod(n: number, unit: "days" | "working" | "weeks" | "months", today: string): Period | null {
  if (!Number.isInteger(n) || n < 1 || n > 1000) return null;
  if (unit === "working") return n === 5 ? "d5" : n === 10 ? "d10" : null;
  if (unit === "days") {
    if (n === 30) return "d30";
    if (n === 90) return "d90";
    return { from: addDays(today, 1 - n), to: null };
  }
  if (unit === "weeks") return { from: addDays(today, 1 - 7 * n), to: null };
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const d = Number(today.slice(8, 10));
  const total = y * 12 + (m - 1) - n;
  const backY = Math.floor(total / 12);
  const backM = (total % 12) + 1;
  const back = `${backY}-${pad(backM)}-${pad(Math.min(d, Number(lastDayOf(backY, backM).slice(8))))}`;
  return { from: addDays(back, 1), to: null };
}

const unitOf = (text: string): "days" | "working" | "weeks" | "months" =>
  /עבודה|working/.test(text)
    ? "working"
    : /שבועות|weeks/.test(text)
      ? "weeks"
      : /חודשים|months/.test(text)
        ? "months"
        : "days";

const g = (m: RegExpExecArray, i: number): string => m[i] ?? "";

interface Rule {
  re: RegExp;
  build: (m: RegExpExecArray, today: string) => Period | null;
}

/** Tried in this order. A phrase that matches but cannot be read moves on to the next rule. */
const RULES: Rule[] = [
  // "from X until now", "from X to Y": the end "now" or "today" is open (to null).
  {
    re: new RegExp(`\\b(?:from|since)\\s+(${DATE_EN})\\s+(?:to|until|till|through)\\s+(now|today|${DATE_EN})\\b`, "u"),
    build: (m, t) => span(g(m, 1), /^(now|today)$/.test(g(m, 2)) ? null : g(m, 2), t),
  },
  // "since X", "from X": from X until now.
  { re: new RegExp(`\\b(?:from|since)\\s+(${DATE_EN})`, "u"), build: (m, t) => span(g(m, 1), null, t) },
  // "on 26 Dec", "on 26.12": one day. A month alone is not a day, so that moves on to the next rule.
  {
    re: new RegExp(`\\bon\\s+(${DATE_EN})`, "u"),
    build: (m, t) => {
      const mo = momentOf(g(m, 1), t);
      return mo === null || mo.d === null ? null : span(g(m, 1), g(m, 1), t);
    },
  },
  // Hebrew: "מ-1 בספטמבר עד היום", "מאז ספטמבר", "מ-1 בספטמבר".
  {
    re: new RegExp(`(?<!\\p{L})(?:מאז|מ-?)\\s*(${DATE_HE})\\s+ו?עד\\s+(היום|עכשיו|${DATE_HE})(?!\\p{L})`, "u"),
    build: (m, t) => span(g(m, 1), /^(היום|עכשיו)$/.test(g(m, 2)) ? null : g(m, 2), t),
  },
  { re: new RegExp(`(?<!\\p{L})(?:מאז|מ-?)\\s*(${DATE_HE})(?!\\p{L})`, "u"), build: (m, t) => span(g(m, 1), null, t) },
  // "in October", "in the October"; Hebrew "באוקטובר".
  { re: new RegExp(`\\bin\\s+(?:the\\s+)?(${EN})\\b`, "u"), build: (m, t) => inMonth(g(m, 1), t) },
  { re: new RegExp(`(?<!\\p{L})ב(${HE})(?!\\p{L})`, "u"), build: (m, t) => inMonth(g(m, 1), t) },
  // "in the last 90 days", "last 6 weeks", "last 10 working days"; Hebrew "ב-6 השבועות האחרונים".
  {
    re: /\b(?:in\s+(?:the\s+)?)?last\s+(\d{1,3})\s+(working\s+days|days|weeks|months)\b/u,
    build: (m, t) => lastPeriod(Number(g(m, 1)), unitOf(g(m, 2)), t),
  },
  {
    re: /(?<!\p{L})ב-?(\d{1,3})\s+ה?(ימי\s+ה?עבודה|ימים|שבועות|חודשים)\s+ה?אחרונים(?!\p{L})/u,
    build: (m, t) => lastPeriod(Number(g(m, 1)), unitOf(g(m, 2)), t),
  },
  { re: /\blast\s+week\b/u, build: (_m, t) => lastPeriod(7, "days", t) },
  { re: /\blast\s+month\b/u, build: (_m, t) => lastPeriod(1, "months", t) },
  {
    re: /\byesterday\b|(?<!\p{L})אתמול(?!\p{L})/u,
    build: (_m, t) => ({ from: addDays(t, -1), to: addDays(t, -1) }),
  },
  { re: /\bsprint\b|(?<!\p{L})ב?ספרינט(?!\p{L})/u, build: () => "sprint" },
  // "until today" and "עד היום" are a range's end, not today.
  { re: /(?<!until\s+)\btoday\b|(?<!ו?עד\s+)(?<!\p{L})היום(?!\p{L})/u, build: () => "today" },
];

/**
 * The period a sentence says, and the sentence without that phrase. Null when it says none. Text is read in lower case.
 * Only the first phrase found is used.
 */
export function periodPhrase(text: string, today: string): { period: Period; rest: string } | null {
  const t = text.toLowerCase();
  for (const rule of RULES) {
    const m = rule.re.exec(t);
    if (!m) continue;
    const period = rule.build(m, today);
    if (period === null) continue;
    return { period, rest: `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}` };
  }
  return null;
}
