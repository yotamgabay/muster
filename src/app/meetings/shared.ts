import type { MeetingKind } from "@/lib/types";

export const KIND_LABEL: Record<MeetingKind, string> = { retro: "Retro", planning: "Planning", other: "Meeting" };

/** 3725 -> "1:02:05" */
export function stamp(seconds: number): string {
  const s = Math.floor(seconds);
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}
/** "1 h 32 min" */
export function length(seconds: number): string {
  const min = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(min / 60);
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`;
}
/** Keeps a Hebrew name from reordering the English text around it. */
export const apart = (s: string) => (s ? `\u2068${s}\u2069` : "");
