"use client";
import { type FormEvent, useEffect, useRef, useState, useTransition } from "react";
import { Dialog } from "@/components/dialog";
import { useStrings } from "@/components/strings";
import { Button, Field, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { DayEvent } from "@/lib/google";
import { findWhen } from "@/lib/when";
import { addToCalendar, calendarDay } from "./calendar-actions";

const LENGTHS = [15, 30, 45, 60, 90] as const;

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
  const t = useStrings().library;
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
      .catch(() => answer(() => setLoadError(t.couldNotRead)));
  }, [day, pointId, from, t]);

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
        setError(t.notSavedFile);
      }
    });
  };

  return (
    <Dialog open onClose={onClose} title={t.addEventTitle}>
      <form onSubmit={save} className="grid gap-4" noValidate>
        <Field label={t.eventTitle} htmlFor="event-title">
          <input
            id="event-title"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            className={inputClass}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t.eventDate} htmlFor="event-day">
            <input
              id="event-day"
              type="date"
              required
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className={inputClass}
            />
            {/* The words the date came from, until the lead changes it. */}
            {found.dayFrom && day === found.day && (
              <p className="text-xs text-dim">
                {t.fromWords}: <bdi>{found.dayFrom}</bdi>
              </p>
            )}
          </Field>
          <Field label={t.eventTime} htmlFor="event-time">
            <input
              id="event-time"
              type="time"
              required
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className={inputClass}
            />
            {found.timeFrom && time === found.time && (
              <p className="text-xs text-dim">
                {t.fromWords}: <bdi>{found.timeFrom}</bdi>
              </p>
            )}
          </Field>
          <Field label={t.eventLength} htmlFor="event-length">
            <select
              id="event-length"
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              className={inputClass}
            >
              {LENGTHS.map((n) => (
                <option key={n} value={n}>
                  {n === 60 ? t.hour : n === 90 ? t.hourHalf : t.minutes(n)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <section aria-label={t.dayEvents} className="min-w-0">
          {!day ? null : loadError ? (
            <p role="alert" className="text-sm">
              {loadError}
            </p>
          ) : events === null ? (
            <p className="text-sm text-dim">{t.readingCalendar}</p>
          ) : events.length === 0 ? (
            <p className="text-sm text-dim">{t.nothingThatDay}</p>
          ) : (
            <ul className="max-h-40 divide-y divide-line overflow-y-auto">
              {events.map((ev) => (
                <li key={ev.id} className="flex min-w-0 gap-3 py-1.5 text-sm">
                  <span className="w-16 shrink-0 text-dim">{ev.allDay ? t.allDay : ev.time}</span>
                  <bdi className="min-w-0 break-words">{ev.title}</bdi>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy || !ready || demo}>
            {busy ? t.savingEvent : t.saveEvent}
          </Button>
          {demo && <span className="text-sm text-dim">{t.sampleNotSent}</span>}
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
