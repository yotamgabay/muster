/** What the library works out from its rows, on the server and in the browser. */
import { addDays, formatDay } from "@/lib/dates";
import type { Lang } from "@/lib/lang";
import type { LibraryRow } from "@/lib/meetings/store";
import type { en } from "@/strings/en";
import { lanes } from "./[id]/lanes";

/** "Today", "Yesterday", or "Sunday, 27 December", with the year when it is not this one. */
export function dayName(day: string, today: string, lang: Lang, t: typeof en): string {
  if (day === today) return t.review.today;
  if (day === addDays(today, -1)) return t.review.yesterday;
  const locale = lang === "he" ? "he-IL" : "en-GB";
  const year = day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric";
  return `${formatDay(day, { weekday: "long" }, locale)}, ${formatDay(day, { day: "numeric", month: "long", year }, locale)}`;
}

/** A speaker's name in the screen's language: "Speaker 4" from the file reads "Voice 4". */
export function speakerName(name: string, t: typeof en): string {
  const n = /^Speaker (\d+)$/.exec(name)?.[1];
  if (n) return t.timeline.voice(Number(n));
  return !name || name === "Unknown voice" ? t.timeline.unknownVoice : name;
}

export interface Strip {
  /** The voice's name, which picks its colour. */
  name: string;
  unnamed: boolean;
  d: string;
  width: number;
}
/** One line of blocks per speaker, in a box 1000 wide and 44 high. Touching blocks are one, so the paths stay short. */
export function stripOf(row: Pick<LibraryRow, "speakers" | "lines" | "seconds">): Strip[] {
  const byId = new Map(row.speakers.map((s) => [s.id, s]));
  const unchecked = new Set(row.speakers.filter((s) => s.suggested).map((s) => s.id));
  const { lanes: all, end } = lanes(
    row.lines.map((l) => ({ ...l, text: "" })),
    new Map(row.speakers.map((s) => [s.id, s.name])),
    row.seconds,
    unchecked,
  );
  if (!(end > 0)) return [];
  const step = all.length > 4 ? 32 / (all.length - 1) : 11;
  const width = Math.min(8, step);
  const x = (seconds: number) => Number(((seconds / end) * 1000).toFixed(1));
  return all.map((lane, i) => {
    const y = Number((6 + i * step).toFixed(1));
    const merged: [number, number][] = [];
    for (const b of lane.blocks) {
      const last = merged.at(-1);
      if (last && x(b.from) - x(last[1]) <= 1) last[1] = Math.max(last[1], b.to);
      else merged.push([b.from, b.to]);
    }
    return {
      name: lane.name,
      unnamed: lane.voices.every((id) => byId.get(id)?.unnamed),
      d: merged.map(([from, to]) => `M${x(from)} ${y}H${x(to)}`).join(""),
      width: Number(width.toFixed(1)),
    };
  });
}
