/** Pure helpers for the Ctrl/Cmd+K palette and for avatar colours. No database imports, so client code can use them. */
import type { RecorderState } from "@/app/meetings/recorder";
import { memberName } from "./member-name";
import type { Ticket } from "./tickets";

export interface Item {
  id: string;
  label: string;
  hint: string;
  href: string;
  /** A person's bare name, when the label adds a role or number to tell namesakes apart. */
  name?: string;
  /** Text to match instead of label and hint. */
  search?: string;
  /** The Jira key, for a ticket. */
  ticket?: string;
  /** A finished ticket: found only by its exact key. */
  done?: boolean;
  /** Opens in a new tab, not in the app. */
  external?: boolean;
}

export const PALETTE_MAX = 50;

/** Six dark tones, each dark enough for white letters. */
const AVATAR_TONES = ["#0f6f68", "#2f5d9e", "#6b4fa8", "#a1475a", "#8a5a12", "#3d6b2a"] as const;

/** The same name always gets the same colour. */
export function avatarColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length] ?? AVATAR_TONES[0];
}

/** The first six team members each get their own tone; anyone else keeps avatarColor. */
export function toneFor(name: string, team: readonly string[]): string {
  const i = team.indexOf(name);
  return AVATAR_TONES[i] ?? avatarColor(name);
}

/** Twelve tones for the voices on a meeting's timeline: the six avatar tones, then six more that are clearly apart. */
const VOICE_TONES: readonly string[] = [
  ...AVATAR_TONES,
  "#c0392b",
  "#0891b2",
  "#c026a3",
  "#ca8a04",
  "#6b7280",
  "#1e3a8a",
];

/**
 * One colour per voice, in the same order as the names. A first-six team member gets their own tone,
 * the others the first tone not yet used. Past twelve voices, colours repeat.
 */
export function voiceColors(names: readonly string[], team: readonly string[]): string[] {
  const taken = new Set<string>();
  const own = names.map((name) => {
    const i = team.indexOf(name);
    const tone = i >= 0 && i < AVATAR_TONES.length ? VOICE_TONES[i] : undefined;
    if (tone === undefined || taken.has(tone)) return undefined;
    taken.add(tone);
    return tone;
  });
  return own.map((tone, p) => {
    if (tone !== undefined) return tone;
    const free = VOICE_TONES.find((t) => !taken.has(t));
    if (free !== undefined) {
      taken.add(free);
      return free;
    }
    return VOICE_TONES[p % VOICE_TONES.length] ?? AVATAR_TONES[0];
  });
}

const PAGES: [string, string][] = [
  ["/", "Today"],
  ["/presence", "Presence"],
  ["/reviews", "Reviews"],
  ["/meetings", "Meetings"],
  ["/knowledge", "Knowledge"],
  ["/team", "Team"],
  ["/team/manage", "Manage team"],
  ["/flow", "Delivery times"],
  ["/settings", "Settings"],
];

/** Everything the palette can jump to, in the order it lists them. */
export function paletteItems(
  members: { id: number; name: string; role: string; active: boolean }[],
  meetings: { id: number; title: string; day: string }[],
  recordingId: number,
  tickets: Ticket[] = [],
  demo = false,
  status: RecorderState["status"] = "on",
): Item[] {
  // Ask Shlomi comes first, so Enter on an empty box opens it.
  const items: Item[] = [
    { id: "ask", label: "Ask Shlomi", hint: "Action", href: "#ask" },
    { id: "standup", label: "Start standup", hint: "Action", href: "/standup" },
  ];
  if (recordingId && demo) {
    items.push({
      id: "recording",
      label: "Go to recording",
      hint: status === "saving" ? "Saving" : "Switch to your own data to stop",
      href: "/settings",
    });
  } else if (recordingId) {
    const hint = status === "saving" ? "Saving" : status === "paused" ? "Paused" : "Recording now";
    items.push({ id: "recording", label: "Go to recording", hint, href: `/meetings/${recordingId}` });
  } else {
    items.push({ id: "new", label: "New recording", hint: "Action", href: "/meetings?new=1" });
  }
  for (const [href, label] of PAGES) items.push({ id: `page:${href}`, label, hint: "Page", href });
  for (const m of members) {
    const label = memberName(m, members);
    const role = label.endsWith(`(${m.role})`) ? "" : m.role;
    items.push({
      id: `person:${m.id}`,
      label,
      name: m.name,
      hint: [role, m.active ? "" : "inactive"].filter(Boolean).join(" · "),
      href: `/people/${m.id}`,
    });
  }
  for (const m of meetings) {
    items.push({ id: `meeting:${m.id}`, label: m.title, hint: m.day, href: `/meetings/${m.id}` });
  }
  for (const t of tickets) {
    const label = `${t.key} ${t.title}`;
    items.push({
      id: `ticket:${t.key}`,
      label,
      hint: `${t.owner} · ${t.status}`,
      href: t.url,
      search: label,
      ticket: t.key,
      done: t.done,
      external: true,
    });
  }
  return items;
}

/**
 * Every word of the query must appear in the label or the hint (ignoring case). Keeps the order.
 * Tickets are listed only once something is typed, and an exact key comes first.
 * A finished ticket is listed only for its exact key, so the list stays short.
 */
export function filterItems(items: Item[], query: string): Item[] {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const matched = items.filter((it) => {
    if (it.ticket !== undefined && words.length === 0) return false;
    if (it.done && it.ticket?.toLowerCase() !== q) return false;
    const text = (it.search ?? `${it.label} ${it.hint}`).toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const exact = matched.find((it) => it.ticket !== undefined && it.ticket.toLowerCase() === q);
  const ordered = exact ? [exact, ...matched.filter((it) => it !== exact)] : matched;
  return ordered.slice(0, PALETTE_MAX);
}

/** The new highlighted index for an arrow, Home or End key (arrows wrap), or null for any other key. */
export function moveIndex(i: number, key: string, n: number): number | null {
  if (n <= 0) return null;
  switch (key) {
    case "ArrowDown":
      return (i + 1) % n;
    case "ArrowUp":
      return (i - 1 + n) % n;
    case "Home":
      return 0;
    case "End":
      return n - 1;
    default:
      return null;
  }
}

/**
 * Ctrl+K or Cmd+K, without Alt. With a non-Latin layout (Hebrew) the key is not "k",
 * so the physical key (code "KeyK") counts too, unless the layout types a Latin letter there (Dvorak).
 */
export function isPaletteKey(e: {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}): boolean {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
  if (e.key.toLowerCase() === "k") return true;
  return e.code === "KeyK" && !/^[a-z]$/i.test(e.key);
}
