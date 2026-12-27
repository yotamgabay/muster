/**
 * Reads the team's own estimate field from Jira. The field can hold a number (days), a duration such as "2d" or "4h",
 * or a select option. Anything else is kept as text so the lead can see what could not be read.
 */

const HOURS_PER_DAY = 8;
const DAYS_PER_WEEK = 5;
const UNREAD_MAX = 40;

/** One `<number><unit>` piece, such as "1d" or "4 h". */
const PIECE = /(\d+(?:[.,]\d+)?)\s*(weeks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m)/gi;

function dayValue(unit: string): number {
  const u = unit.toLowerCase();
  if (u.startsWith("w")) return DAYS_PER_WEEK;
  if (u.startsWith("d")) return 1;
  if (u.startsWith("h")) return 1 / HOURS_PER_DAY;
  return 1 / (HOURS_PER_DAY * 60);
}

/** Days for a text such as "2d", "4h", "1w 1d" or "3"; null when the text is anything else. */
function parseText(raw: string): number | null {
  const text = raw.trim();
  if (text === "") return null;
  if (/^\d+(?:[.,]\d+)?$/.test(text)) return Number(text.replace(",", "."));
  let total = 0;
  let used = "";
  for (const m of text.matchAll(PIECE)) {
    const [whole = "", amount = "", unit = ""] = m;
    total += Number(amount.replace(",", ".")) * dayValue(unit);
    used += whole;
  }
  // Every character must belong to a piece (spaces aside), so "2-3d" or "Large 2d" is not read.
  if (used === "" || used.replace(/\s/g, "") !== text.replace(/\s/g, "")) return null;
  return total;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function readEstimate(v: unknown): { days: number | null; unread: string | null } {
  if (v === null || v === undefined) return { days: null, unread: null };
  if (typeof v === "number") {
    if (Number.isFinite(v) && v >= 0) return { days: round(v), unread: null };
    return { days: null, unread: String(v).slice(0, UNREAD_MAX) };
  }
  // A select option comes as { value }.
  const text = typeof v === "object" && v !== null && "value" in v ? (v as { value: unknown }).value : v;
  if (text === null || text === undefined) return { days: null, unread: null };
  if (typeof text === "number") return readEstimate(text);
  if (typeof text !== "string") return { days: null, unread: null };
  if (text.trim() === "") return { days: null, unread: null };
  const days = parseText(text);
  if (days === null) return { days: null, unread: text.trim().slice(0, UNREAD_MAX) };
  return { days: round(days), unread: null };
}
