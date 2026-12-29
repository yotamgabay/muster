/** Local-day helpers. Never use toISOString() to get a day: it shifts across time zones. */
export function toDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function fromDay(day: string): Date {
  // A missing part becomes NaN, so bad input gives an invalid date rather than a plausible one.
  const [y = Number.NaN, m = Number.NaN, d = Number.NaN] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(day: string, n: number): string {
  const d = fromDay(day);
  d.setDate(d.getDate() + n);
  return toDay(d);
}
export function today(): string {
  return toDay(new Date());
}
/** Inclusive on both ends. */
export function dayRange(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}
export function weekday(day: string): number {
  return fromDay(day).getDay();
}
export function isDay(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && toDay(fromDay(v)) === v;
}
/** First day of the week containing `day`, given the first working weekday (0 = Sunday). */
export function weekStart(day: string, first: number): string {
  return addDays(day, -((weekday(day) - first + 7) % 7));
}
export function formatDay(
  day: string,
  opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
  locale = "en-GB",
): string {
  return fromDay(day).toLocaleDateString(locale, opts);
}
/** "26 Dec", or "26 Dec to 28 Dec". The locale and the word for "to" are the page's own; left out, English. */
export function formatSpan(start: string, end: string, locale = "en-GB", to = " to "): string {
  const from = formatDay(start, undefined, locale);
  return start === end ? from : `${from}${to}${formatDay(end, undefined, locale)}`;
}
/** "0.4 days", "12 days", "–" */
export function formatDays(n: number | null): string {
  if (n === null) return "–";
  if (n < 0.05) return "less than a day";
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} days`;
}
