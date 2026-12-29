"use client";
/**
 * "Record when it starts". The timer lives in this module, outside the pages, so it goes on while the lead moves around
 * Troop. A reload forgets it.
 */
import { useSyncExternalStore } from "react";
import { fromDay } from "@/lib/dates";
import { record } from "./recorder";

/** A timer that fires this late (the computer slept) starts nothing. */
const LATE = 5 * 60_000;

export interface Armed {
  /** The event waited for, or "". */
  key: string;
  /** The event waited for, kept here so it can still be cancelled after the calendar no longer shows it. */
  event: Upcoming | null;
  /** Why the recording did not start, or "". */
  problem: string;
}
const IDLE: Armed = { key: "", event: null, problem: "" };
let state = IDLE;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const set = (next: Armed) => {
  state = next;
  for (const l of listeners) l();
};

export type Upcoming = { day: string; time: string; title: string };
export const eventKey = (e: Upcoming) => `${e.day} ${e.time} ${e.title}`;
export const armed = () => state;

/** Waits for the event's start and records once, under its title. A second call for the same event cancels. */
export function toggle(event: Upcoming, untitled: string) {
  clearTimeout(timer);
  const key = eventKey(event);
  if (state.key === key) return set(IDLE);
  const [h = 0, m = 0] = event.time.split(":").map(Number);
  const at = fromDay(event.day);
  at.setHours(h, m, 0, 0);
  timer = setTimeout(
    async () => {
      set(IDLE);
      if (Date.now() - at.getTime() > LATE) return;
      const title = event.title.trim().slice(0, 120) || untitled;
      // While something else is being recorded, record() starts nothing and says so.
      const r = await record({ title, day: event.day, kind: "other", withId: null }, 0);
      if (typeof r === "string") set({ key: "", event: null, problem: r });
    },
    Math.max(0, at.getTime() - Date.now()),
  );
  set({ key, event, problem: "" });
}

export function useArmed(): Armed {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    armed,
    () => IDLE,
  );
}
