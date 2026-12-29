/**
 * The recent questions of the Ask Shlomi screen, kept in the browser, and the question the palette hands over to it.
 * Client-safe: no database.
 */
import type { ChatView, Source } from "./ask-chat";
import { ASK_EVENT, type Chips, parseChips } from "./ask-panel";

/** One question. A model's answer is kept as it came; a question the plain rules read keeps only its chips. */
export type Recent = { id: string; thread: string; q: string } & (
  | { kind: "chat"; a: string; sources: Source[]; views: ChatView[] }
  | { kind: "chips"; chips: Chips }
);

export const RECENT_KEY = { live: "troop:ask:live", demo: "troop:ask:demo" } as const;
const MAX = 20;
const TEXT_MAX = 500;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isSource = (v: unknown) => isObject(v) && typeof v.label === "string" && typeof v.href === "string";

/** Does a kept view have what drawing it needs? */
function isView(v: unknown): boolean {
  if (!isObject(v)) return false;
  if (v.type === "card") return isObject(v.row) && typeof v.row.ref === "string" && typeof v.row.href === "string";
  if (v.type === "bar" || v.type === "line") return Array.isArray(v.points) && v.points.every(isObject);
  if (v.type === "table") {
    if (!Array.isArray(v.columns) || !Array.isArray(v.rows)) return false;
    return v.rows.every((r) => isObject(r) && Array.isArray(r.cells));
  }
  return (v.type === "list" || v.type === "timeline") && Array.isArray(v.rows) && v.rows.every(isSource);
}

function isRecent(v: unknown): v is Recent {
  if (!isObject(v) || typeof v.id !== "string" || typeof v.thread !== "string" || typeof v.q !== "string") return false;
  if (v.kind === "chips") return "chips" in parseChips(v.chips);
  return (
    v.kind === "chat" &&
    typeof v.a === "string" &&
    Array.isArray(v.sources) &&
    v.sources.every(isSource) &&
    Array.isArray(v.views) &&
    v.views.every(isView)
  );
}

/** Newest first. Storage that cannot be read is empty; an old or malformed entry is skipped. */
export function readRecent(key: string): Recent[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isRecent).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

/** Puts the entry first and keeps the newest 20. When the browser's storage is full, the oldest go until it fits. */
export function addRecent(key: string, entry: Recent): Recent[] {
  const all = [entry, ...readRecent(key)].slice(0, MAX);
  for (let count = all.length; count > 0; count--) {
    const list = all.slice(0, count);
    try {
      localStorage.setItem(key, JSON.stringify(list));
      return list;
    } catch {
      // Try again with one fewer.
    }
  }
  // Nothing can be stored: the screen still shows them.
  return all;
}

let handed: string | null = null;

/** Keeps a question for the Ask screen, and tells an open one that it is there. */
export function handOver(text: string): void {
  handed = text.slice(0, TEXT_MAX);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ASK_EVENT));
}

/** The question handed over, once; null when there is none. */
export function takeHandOver(): string | null {
  const text = handed;
  handed = null;
  return text;
}
