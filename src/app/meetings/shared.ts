import type { MeetingKind } from "@/lib/types";

export const KIND_LABEL: Record<MeetingKind, string> = {
  retro: "Retro",
  planning: "Planning",
  oneonone: "1:1",
  outside: "With other teams",
  other: "Meeting",
};

/** The mark a suggested voice's name ends with on the page, which is said in the screen's language where it is shown. */
export const UNCHECKED = ", not checked";

/** The recorder's problems that the live screen says in its own language. */
export const NOT_ANSWERING = "Troop does not answer. Still recording; it is saved once Troop is back.";
export const NOT_SAVED = "The mark was not saved. Is Troop still running?";

/** 3725 -> "1:02:05" */
export function stamp(seconds: number): string {
  const s = Math.floor(seconds);
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}
/** The transcript's time, as design-source writes it: 65 -> "01:05", 0 -> "00:00". */
export function mmss(seconds: number): string {
  const s = Math.floor(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
/** "1 h 32 min" */
export function length(seconds: number): string {
  const min = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(min / 60);
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`;
}
/** Keeps a Hebrew name from reordering the English text around it. */
export const apart = (s: string) => (s ? `\u2068${s}\u2069` : "");

/**
 * Which way to read a text. The browser's own dir="auto" looks at the first letter only, so a Hebrew
 * sentence that starts with "PR" or a ticket number would come out in the wrong order.
 */
export function dirOf(text: string): "rtl" | "ltr" {
  const count = (letters: RegExp, s = text) => s.match(letters)?.length ?? 0;
  const english = text.replace(/\b[A-Z][A-Z0-9]+-\d+\b/g, "");
  return count(/[\u0590-\u08ff]/g) * 5 > count(/[a-z]/gi, english) ? "rtl" : "ltr";
}
/** For plain text, which has no dir: marks a line whose first letter would read it the other way. */
export const lead = (line: string, dir: "rtl" | "ltr") => {
  const first = line.match(/[A-Za-z\u0590-\u08ff]/)?.[0];
  if (!first || /[A-Za-z]/.test(first) !== (dir === "rtl")) return line;
  return (dir === "rtl" ? "\u200f" : "\u200e") + line;
};
/**
 * For display only: ends a Hebrew sentence before the browser joins it to the English after it, and keeps a
 * Hebrew prefix ("ב-") on the same line as its English term.
 */
export const shown = (text: string) =>
  (dirOf(text) === "rtl"
    ? text
        .replace(
          /(?:(?<!\.)\.+|[!?])(?=\s+["'“‘«״׳([{#@]{0,3}[A-Za-z0-9])(?:(?<=(?<![א-ת])[ובהלכמש]{1,3}[-־]?[A-Za-z](?:[\w+#./-]*[\w+#])?(?: +[A-Za-z0-9](?:[\w+#./-]*[\w+#])?)*(?:\.+|[!?]))|(?<=[א-ת](?:[^.!?"'‘“”«»״׳]|(?<=[A-Za-zא-ת])['׳]|[.!?](?!\s))*(?:(?<!\.)\.+|[!?]))(?=\s(?:\s*["“«״][^"“”«»״]*["”»״])?(?:[^.!?"“”«»״]|[.!?](?![\s"'”»״׳]))*[א-ת]))/g,
          "$&\u200f",
        )
        // Left to right from a number that opens an all-English sentence, or a quote with more English after it.
        // Anywhere else the mark would move the number, or split the pair of quotes.
        .replace(
          /(\u200f\s+)(?=\d[^A-Za-zא-ת]*[A-Za-z](?:[^א-ת.!?]|[.!?](?!\s))*(?:[.!?]\s|$)|["'“‘«״׳](?![^א-ת]*[^\sא-ת]["'”’»״׳][^A-Za-zא-ת]*(?:[א-ת]|$))[^א-ת]*?["'”’»״׳](?![A-Za-z])[^A-Za-zא-ת]*[A-Za-z]|@(?=[A-Za-z0-9])|#(?=[A-Za-z])|#\d[^A-Za-zא-ת]*[A-Za-z]|[([{](?:@(?=[A-Za-z0-9])|#(?=[A-Za-z])|#?\d[^A-Za-z)\]}א-ת]*[A-Za-z])|[([{#](?:[^א-ת.!?]|[.!?](?!\s))*(?:[.!?]\s|$)|[([{][^)\]}א-ת]*[)\]}](?![A-Za-z])[^A-Za-zא-ת]*[A-Za-z])/g,
          "$1\u200e",
        )
    : text
  ).replace(/(?<=[א-ת][-־])(?=[A-Za-z0-9])|(?<=\b[A-Z][A-Z0-9_]+-)(?=\d)/g, "\u2060");
/** shown() for text that is copied: a ticket key keeps its plain hyphen, so it can be pasted into Jira search. */
export const copied = (text: string) => shown(text).replace(/(?<=\b[A-Z][A-Z0-9_]+-)\u2060(?=\d)/g, "");
/** The text without the marks shown() adds, also for words copied from the page. */
export const unmarked = (text: string) => text.replace(/[\u200e\u200f\u2060]/g, "");
/** Where the character at each place in `text` sits in `drawn` (`text` with marks added), so highlights still land. */
export function drawnAt(text: string, drawn = shown(text)): (i: number) => number {
  const at: number[] = [];
  let j = 0;
  for (let i = 0; i < text.length; i++) {
    while (drawn[j] !== text[i]) j++;
    at.push(j++);
  }
  return (i) => at[i] ?? drawn.length;
}
/** Where `words` occur in `text`, as pairs of start and end. */
export function places(text: string, words: string): [number, number][] {
  const out: [number, number][] = [];
  const low = text.toLowerCase();
  const w = words.toLowerCase();
  if (w) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) out.push([i, i + w.length]);
  return out;
}
/** A click with no modifier key: one the page may take over from the browser. */
export const plainClick = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }) =>
  !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey);
/** Seconds left at the pace so far, or null while it is too early to tell. */
export function timeLeft(first: { at: number; share: number }, now: { at: number; share: number }): number | null {
  const share = now.share - first.share;
  const seconds = (now.at - first.at) / 1000;
  return share < 0.03 || seconds < 8 ? null : (seconds / share) * (1 - now.share);
}
