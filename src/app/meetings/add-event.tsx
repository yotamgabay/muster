"use client";
import { type FormEvent, useEffect, useRef, useState, useTransition } from "react";
import { Dialog } from "@/components/dialog";
import { Button, Field, Info, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { DayEvent } from "@/lib/google";
import { findWhen } from "@/lib/when";
import { addToCalendar, calendarDay } from "./calendar-actions";

const LENGTHS = [
  [15, "15 min"],
  [30, "30 min"],
  [45, "45 min"],
  [60, "1 hour"],
  [90, "1 hour 30 min"],
] as const;

/**
 * A small form for one item. Opening it reads the day's events and inserts nothing. Only Save sends the event, with
 * no guests.
 */
export function AddEvent({
  pointId,
  text,
  meetingDay,
  from,
  onClose,
}: {
  pointId: number;
  text: string;
  /** The meeting's day: "Thursday" and similar words are read from it. */
  meetingDay: string;
  /** The data the page was drawn from. */
  from: Mode;
  onClose: () => void;
}) {
  // Prefilled only from what the text says. A part it does not settle stays empty for the lead to fill in.
  const found = findWhen(text, meetingDay);
  const [title, setTitle] = useState(text.slice(0, 200));
  const [day, setDay] = useState(found.day ?? "");
  const [time, setTime] = useState(found.time ?? "");
  const [minutes, setMinutes] = useState<number>(30);
  const [events, setEvents] = useState<DayEvent[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  // Only the newest reply counts: a day picked earlier may answer after a later one.
  const latest = useRef(0);

  useEffect(() => {
    const mine = ++latest.current;
    setEvents(null);
    setLoadError("");
    if (!day) return;
    const answer = (fn: () => void) => {
      if (mine === latest.current) fn();
    };
    calendarDay(pointId, day, from)
      .then((r) => answer(() => (r.ok ? setEvents(r.events ?? []) : setLoadError(r.message))))
      .catch(() => answer(() => setLoadError("Could not read the calendar. Nothing was added.")));
  }, [day, pointId, from]);

  const demo = from === "demo";
  const ready = !!title.trim() && !!day && !!time;
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    start(async () => {
      try {
        const r = await addToCalendar(pointId, { title: title.trim(), day, time, minutes }, from);
        if (r.ok) onClose();
        else setError(r.message);
      } catch {
        setError("Not saved. Is Troop still running?");
      }
    });
  };

  return (
    <Dialog open onClose={onClose} title="Add to calendar">
      <form onSubmit={save} className="grid gap-4" noValidate>
        <Field label="Title" htmlFor="event-title">
          <input
            id="event-title"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            className={inputClass}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="Date"
            htmlFor="event-day"
            info={
              found.dayFrom ? (
                <Info label="Where the date came from">
                  from: <bdi>{found.dayFrom}</bdi>
                </Info>
              ) : undefined
            }
          >
            <input
              id="event-day"
              type="date"
              required
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field
            label="Time"
            htmlFor="event-time"
            info={
              found.timeFrom ? (
                <Info label="Where the time came from">
                  from: <bdi>{found.timeFrom}</bdi>
                </Info>
              ) : undefined
            }
          >
            <input
              id="event-time"
              type="time"
              required
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Length" htmlFor="event-length">
            <select
              id="event-length"
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              className={inputClass}
            >
              {LENGTHS.map(([n, label]) => (
                <option key={n} value={n}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <section aria-label="That day's events" className="min-w-0">
          {!day ? (
            <p className="text-sm text-dim">Choose a date to see that day.</p>
          ) : loadError ? (
            <p role="alert" className="text-sm">
              {loadError}
            </p>
          ) : events === null ? (
            <p className="text-sm text-dim">Reading the calendar…</p>
          ) : events.length === 0 ? (
            <p className="text-sm text-dim">Nothing that day</p>
          ) : (
            <ul className="max-h-40 divide-y divide-line overflow-y-auto">
              {events.map((ev) => (
                <li key={ev.id} className="flex min-w-0 gap-3 py-1.5 text-sm">
                  <span className="w-16 shrink-0 text-dim">{ev.allDay ? "All day" : ev.time}</span>
                  <bdi className="min-w-0 break-words">{ev.title}</bdi>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy || !ready || demo}>
            {busy ? "Saving…" : "Save"}
          </Button>
          {demo && <span className="text-sm text-dim">Sample data is never sent</span>}
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
