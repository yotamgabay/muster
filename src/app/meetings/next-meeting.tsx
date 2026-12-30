"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useStrings } from "@/components/strings";
import { buttonClass } from "@/components/ui";
import { eventKey, toggle, useArmed } from "./auto-record";
import type { NextMeeting } from "./calendar-actions";
import { dirOf, shown } from "./shared";

/** The open question carried into the next meeting. */
export interface Carry {
  meetingId: number;
  line: number | null;
  title: string;
  text: string;
}

/** The next event on the calendar today, and the button that records it when it starts. */
export function NextCard({ next, carry }: { next: NextMeeting | null; carry: Carry | null }) {
  const t = useStrings().library;
  const armed = useArmed();
  const [passed, setPassed] = useState(0);
  // Counts the minutes down on the page; nothing is asked of the server.
  useEffect(() => {
    if (!next) return;
    const from = Date.now();
    setPassed(0);
    const timer = setInterval(() => setPassed(Math.floor((Date.now() - from) / 60_000)), 15_000);
    return () => clearInterval(timer);
  }, [next]);

  const problem = armed.problem && (
    <p role="alert" className="mt-3 rounded-md bg-bad-soft px-3 py-2 font-medium">
      {armed.problem}
    </p>
  );
  // Armed for an event the calendar no longer shows first (moved, deleted, or the read failed): its button stays,
  // so the recording can still be cancelled before it starts.
  if (armed.event && (!next || eventKey(next) !== armed.key)) {
    const waiting = armed.event;
    return (
      <>
        <div className="mt-[26px] flex flex-wrap items-center gap-7 rounded-[14px] bg-side px-6 py-5">
          <div className="min-w-0 flex-[1_1_300px]">
            <div className="text-lg font-semibold [overflow-wrap:anywhere]">
              <bdi>{shown(waiting.title)}</bdi>
            </div>
          </div>
          <button
            type="button"
            aria-pressed={true}
            onClick={() => toggle(waiting, t.kinds.other)}
            className={`${buttonClass.plain} whitespace-nowrap px-[18px]`}
          >
            {t.willRecord(waiting.time)}
          </button>
        </div>
        {problem}
      </>
    );
  }
  if (!next || next.minutes - passed <= 0) return problem || null;
  const on = armed.key === eventKey(next);
  return (
    <>
      <div className="mt-[26px] flex flex-wrap items-center gap-7 rounded-[14px] bg-side px-6 py-5">
        <div>
          <div className="text-[26px] font-semibold leading-[1.1]">{next.time}</div>
          <div className="mt-1 text-sm text-dim">{t.inMinutes(next.minutes - passed)}</div>
        </div>
        <div className="min-w-0 flex-[1_1_300px]">
          <div className="text-lg font-semibold [overflow-wrap:anywhere]">
            <bdi>{shown(next.title)}</bdi>
          </div>
          {next.people.length > 0 && (
            <div className="mt-0.5 text-dim">
              <bdi>{next.people.join(", ")}</bdi>
            </div>
          )}
        </div>
        {carry && (
          <Link
            href={`/meetings/${carry.meetingId}${carry.line === null ? "" : `#l${carry.line}`}`}
            className="min-h-11 min-w-0 flex-[0_1_320px] text-start"
          >
            <span className="block text-sm text-dim">
              {t.stillOpen(/^[A-Za-z0-9]/.test(carry.title.trim()))}
              <bdi>{shown(carry.title)}</bdi>
            </span>
            <span dir={dirOf(carry.text)} className="block font-medium [overflow-wrap:anywhere]">
              {shown(carry.text)}
            </span>
          </Link>
        )}
        <button
          type="button"
          aria-pressed={on}
          onClick={() => toggle(next, t.kinds.other)}
          className={`${buttonClass.plain} whitespace-nowrap px-[18px]`}
        >
          {on ? t.willRecord(next.time) : t.recordAtStart}
        </button>
      </div>
      {problem}
    </>
  );
}
