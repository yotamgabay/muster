"use client";
import { type ReactNode, useMemo, useOptimistic, useState, useTransition } from "react";
import { Dialog } from "@/components/dialog";
import { useStrings } from "@/components/strings";
import { Button, Panel } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import type { Mode } from "@/lib/db";
import type { PresenceCount, PresenceEntry, PresenceStatus } from "@/lib/types";
import type { en } from "@/strings/en";
import { bookRange, markOfficeToday, paint, type Result } from "./actions";
import { BrushBar } from "./brush-bar";
import {
  applyPatch,
  type Brush,
  type Cells,
  type Day,
  keyOf,
  namedDays,
  type Patch,
  type Person,
  paintable,
} from "./cells";
import { RangeForm } from "./range-form";
import { RollCall } from "./roll-call";
import { Totals } from "./totals";
import { type Pos, useStroke } from "./use-stroke";

export type { Day };

/** The page's words in the reader's language. */
export type Words = typeof en.presencePage;

/** A message and the month it was made in: it only shows on that month. */
type Note = { month: string; text: string };

/** The saved marks, with changes shown at once and rolled back if the server refuses them. */
function useMarks(entries: PresenceEntry[], month: string, mode: Mode, w: Words) {
  const saved = useMemo(
    () => Object.fromEntries(entries.map((e) => [keyOf(e.memberId, e.day), e.status])) as Cells,
    [entries],
  );
  const [cells, addOptimistic] = useOptimistic(saved, applyPatch);
  const [, startTransition] = useTransition();
  const [error, setError] = useState<Note | null>(null);
  const [notice, setNotice] = useState<Note | null>(null);
  // Going to another month clears the messages, as a fresh page did before; coming back must not show them again.
  const [shownMonth, setShownMonth] = useState(month);
  if (shownMonth !== month) {
    setShownMonth(month);
    setError(null);
    setNotice(null);
  }

  function run(patch: Patch | null, action: () => Promise<Result>, done?: (count: number) => string) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      if (patch) addOptimistic(patch);
      try {
        const res = await action();
        if (!res.ok) setError({ month, text: w.notSaved(w.errors[res.error]) });
        else if (done) setNotice({ month, text: done(res.count) });
      } catch {
        setError({ month, text: w.unreachable });
      }
    });
  }
  const commit = (patch: Patch) => {
    if (patch.targets.length) run(patch, () => paint(patch.targets, patch.status, mode));
  };
  return {
    cells,
    error: error?.month === month ? error.text : null,
    notice: notice?.month === month ? notice.text : null,
    run,
    commit,
  };
}

export function Board({
  mode,
  title,
  nav,
  tabs,
  days,
  members,
  entries,
  year,
  today,
  presence,
  notMarked,
  locale,
}: {
  /** The data set the page was drawn from; the server refuses changes made from another one. */
  mode: Mode;
  /** The month's name, for the header and the totals. */
  title: string;
  nav: ReactNode;
  /** The Team views tabs, drawn right after the page head. */
  tabs?: ReactNode;
  days: Day[];
  members: Person[];
  entries: PresenceEntry[];
  year: PresenceCount[];
  today: string;
  /** The status names, in the page's language. */
  presence: Record<PresenceStatus, string>;
  notMarked: string;
  locale: string;
}) {
  const w = useStrings().presencePage;
  // The first day names the month, so a notice from another month is not shown here.
  const month = days[0]?.day ?? "";
  const marks = useMarks(entries, month, mode, w);
  const [brush, setBrush] = useState<Brush>("office");
  const [booking, setBooking] = useState(false);
  const [totalsOpen, setTotalsOpen] = useState(false);
  /** The squares between two positions that `status` would change. */
  const block = (a: Pos, b: Pos, status: Brush) =>
    members.slice(Math.min(a.r, b.r), Math.max(a.r, b.r) + 1).flatMap((m) =>
      days
        .slice(Math.min(a.c, b.c), Math.max(a.c, b.c) + 1)
        .filter((d) => paintable(d, status) && (marks.cells[keyOf(m.id, d.day)] ?? null) !== status)
        .map((d) => ({ memberId: m.id, day: d.day })),
    );
  const stroke = useStroke(block, marks.commit);
  const cells = stroke.draft ? applyPatch(marks.cells, stroke.draft) : marks.cells;

  function book(memberId: number, from: string, to: string, status: Brush) {
    const who = members.find((m) => m.id === memberId)?.name ?? "";
    marks.run(
      null,
      () => bookRange(memberId, from, to, status, mode),
      (n) => (status ? w.marked(n, presence[status], who) : w.cleared(n, who)),
    );
  }
  const named = namedDays(days);
  const markEveryone = () =>
    marks.run(
      null,
      () => markOfficeToday(mode),
      (n) => (n ? w.markedToday(n) : w.alreadyMarked),
    );

  return (
    <>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h1 className="text-[30px] font-semibold leading-[1.2] tracking-[-0.015em]">{w.title}</h1>
          <p className="mt-0.5 text-dim">{title}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {nav}
          <Button onClick={() => setTotalsOpen(true)}>{w.totals}</Button>
          <Button kind="primary" onClick={() => setBooking(true)}>
            {w.book}
          </Button>
        </div>
      </header>
      {tabs}
      <div className="space-y-4">
        <Panel>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <BrushBar brush={brush} onPick={setBrush} words={w} presence={presence} />
            <Button disabled={!days.some((d) => d.today && d.working)} onClick={markEveryone}>
              {w.markEveryone}
            </Button>
          </div>
          <div aria-live="polite">
            {marks.error && (
              <p role="alert" className="mb-3 rounded-[10px] border-2 border-accent px-3 py-2 font-medium">
                {marks.error}
              </p>
            )}
            {marks.notice && <p className="mb-3 rounded-md bg-sunk px-3 py-2">{marks.notice}</p>}
          </div>
          <RollCall
            key={days[0]?.day}
            days={days}
            members={members}
            cells={cells}
            brush={brush}
            stroke={stroke}
            onCommit={marks.commit}
            words={w}
            presence={presence}
            notMarked={notMarked}
          />
          {named.length > 0 && (
            <ul aria-label={w.holidays} className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              {named.map((n) => (
                <li key={n.from} className="min-w-0 break-words">
                  <span className="text-dim">
                    {n.from === n.to
                      ? formatDay(n.from, undefined, locale)
                      : `${formatDay(n.from, undefined, locale)} – ${formatDay(n.to, undefined, locale)}`}
                  </span>{" "}
                  {n.name}
                  {n.off && <span className="text-dim"> ({w.dayOff})</span>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Dialog open={booking} onClose={() => setBooking(false)} title={w.bookTitle} keepMounted>
        <RangeForm
          members={members}
          today={today}
          onBook={(memberId, from, to, status) => {
            book(memberId, from, to, status);
            setBooking(false);
          }}
          words={w}
          presence={presence}
        />
      </Dialog>
      <Dialog variant="drawer" open={totalsOpen} onClose={() => setTotalsOpen(false)} title={w.totals}>
        <Totals
          month={title}
          days={days}
          members={members}
          cells={cells}
          year={year}
          today={today}
          words={w}
          presence={presence}
        />
      </Dialog>
    </>
  );
}
