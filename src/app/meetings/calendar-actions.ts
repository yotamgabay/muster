"use server";
import { revalidatePath } from "next/cache";
import { isDay, today } from "@/lib/dates";
import { getMode } from "@/lib/db";
import { type DayEvent, dayEvents, GoogleError, insertEvent } from "@/lib/google";
import * as store from "@/lib/meetings/store";

export type CalendarResult = { ok: boolean; message: string; events?: DayEvent[] };
const fail = (message: string): CalendarResult => ({ ok: false, message });
const STALE = "Troop now shows other data than this page. Reload the page.";
const GONE = "That item no longer exists.";
const KINDS = ["todo", "question", "change"];
/** Minutes an event may last: the choices the form offers. */
const LENGTHS = [15, 30, 45, 60, 90];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

/** The day's events on the primary calendar, for the form to show. Sample data never calls Google. */
export async function calendarDay(pointId: unknown, day: unknown, from: unknown): Promise<CalendarResult> {
  if (from !== getMode()) return fail(STALE);
  if (getMode() === "demo") return { ok: true, message: "", events: [] };
  if (!isId(pointId) || !isDay(day)) return fail(GONE);
  if (!store.pointById(pointId)) return fail(GONE);
  try {
    return { ok: true, message: "", events: await dayEvents(day) };
  } catch (e) {
    return fail(e instanceof GoogleError ? e.message : "Could not read the calendar.");
  }
}

export interface NextMeeting {
  day: string;
  /** HH:MM */
  time: string;
  title: string;
  people: string[];
  /** Whole minutes from now until it starts. */
  minutes: number;
}
/**
 * Today's first timed event that has not started. Null on sample data, and on any error, such as Google not being
 * connected: the library then shows no card.
 */
export async function nextMeeting(): Promise<NextMeeting | null> {
  if (getMode() !== "live") return null;
  try {
    const day = today();
    const events = await dayEvents(day);
    const now = new Date();
    for (const e of events) {
      if (e.allDay) continue;
      const [h = 0, m = 0] = e.time.split(":").map(Number);
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
      const left = start.getTime() - now.getTime();
      if (left > 0)
        return { day, time: e.time, title: e.title, people: e.people ?? [], minutes: Math.ceil(left / 60_000) };
    }
    return null;
  } catch {
    return null;
  }
}

/** Adds one event for a point, once. Nothing reaches Google before this runs from the Save button. */
export async function addToCalendar(
  pointId: unknown,
  event: unknown,
  from: unknown,
): Promise<CalendarResult & { url?: string }> {
  if (from !== getMode()) return fail(STALE);
  if (getMode() === "demo") return fail("Sample data is never sent to Google.");
  if (!isId(pointId)) return fail(GONE);
  const point = store.pointById(pointId);
  if (!point || !KINDS.includes(point.kind)) return fail(GONE);
  if (store.pointEvent(pointId)?.url) return fail("This is already in your calendar.");
  const e = (event ?? {}) as Record<string, unknown>;
  const title = typeof e.title === "string" ? e.title.trim() : "";
  if (!title || title.length > 200) return fail("Give the event a title of up to 200 characters.");
  if (!isDay(e.day)) return fail("Choose the date.");
  if (typeof e.time !== "string" || !TIME.test(e.time)) return fail("Choose the time.");
  if (!LENGTHS.includes(e.minutes as number)) return fail("Choose how long it lasts.");
  const [h = 0, m = 0] = e.time.split(":").map(Number);
  const [y = 0, mo = 0, d = 0] = e.day.split("-").map(Number);
  const start = new Date(y, mo - 1, d, h, m);
  try {
    // The id is kept with the point, so a repeat after a lost reply finds the same event.
    const eventId = store.reserveEvent(pointId);
    const { url, at } = await insertEvent(eventId, title, start, e.minutes as number);
    store.saveEventUrl(pointId, url, at);
    revalidatePath("/", "layout");
    return { ok: true, message: "", url };
  } catch (err) {
    return fail(err instanceof GoogleError ? err.message : "Could not add it.");
  }
}
