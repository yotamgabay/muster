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

export type Reading = { days: number | null; unread: string | null };
const NEITHER: Reading = { days: null, unread: null };

/** Reads one text value: days when it parses, otherwise the text itself as unread. */
function readText(text: string): Reading {
  const trimmed = text.trim();
  if (trimmed === "") return NEITHER;
  const days = parseText(trimmed);
  if (days === null) return { days: null, unread: trimmed.slice(0, UNREAD_MAX) };
  return { days: round(days), unread: null };
}

/** The text inside a Jira document (rich text, such as `{ type: "doc", content: [...] }`), in order. */
function documentText(node: unknown): string {
  if (typeof node !== "object" || node === null) return "";
  const n = node as { text?: unknown; content?: unknown };
  if (typeof n.text === "string") return n.text;
  return Array.isArray(n.content) ? n.content.map(documentText).join(" ") : "";
}

/** A short name for one item of a list: its value, name or text. Empty when it has none. */
function itemLabel(item: unknown): string {
  if (typeof item === "string" || typeof item === "number") return String(item).trim();
  if (typeof item !== "object" || item === null) return "";
  const o = item as Record<string, unknown>;
  if (o.type === "doc") return documentText(o).trim();
  for (const key of ["value", "name", "text"]) {
    const v = o[key];
    if (typeof v === "string" || typeof v === "number") return String(v).trim();
  }
  return "";
}

export function readEstimate(v: unknown): Reading {
  if (v === null || v === undefined) return NEITHER;
  if (typeof v === "number") {
    if (Number.isFinite(v) && v >= 0) return { days: round(v), unread: null };
    return { days: null, unread: String(v).slice(0, UNREAD_MAX) };
  }
  if (typeof v === "string") return readText(v);
  // A list (multi-select, labels) is never a duration, so its items are listed as unread.
  if (Array.isArray(v)) {
    const labels = v.map(itemLabel).filter((s) => s !== "");
    if (labels.length === 0) return NEITHER;
    return { days: null, unread: labels.join(", ").slice(0, UNREAD_MAX) };
  }
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    // A rich-text field: read the text inside it, so a paragraph "2d" still counts.
    if (o.type === "doc") return readText(documentText(v));
    // A select option comes as { value }.
    if ("value" in o) return readEstimate(o.value);
    const name = typeof o.name === "string" ? o.name.trim() : "";
    return { days: null, unread: (name || "Unknown value").slice(0, UNREAD_MAX) };
  }
  return NEITHER;
}
