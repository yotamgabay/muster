"use client";
import { useMemo, useOptimistic, useState, useTransition } from "react";
import { Button, Panel, PRESENCE_META } from "@/components/ui";
import { plural } from "@/lib/brief";
import { formatDay } from "@/lib/dates";
import type { PresenceCount, PresenceEntry } from "@/lib/types";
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

/** The saved marks, with changes shown at once and rolled back if the server refuses them. */
function useMarks(entries: PresenceEntry[]) {
  const saved = useMemo(
    () => Object.fromEntries(entries.map((e) => [keyOf(e.memberId, e.day), e.status])) as Cells,
    [entries],
  );
  const [cells, addOptimistic] = useOptimistic(saved, applyPatch);
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function run(patch: Patch | null, action: () => Promise<Result>, done?: (count: number) => string) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      if (patch) addOptimistic(patch);
      try {
        const res = await action();
        if (!res.ok) setError(`Not saved. ${res.error}`);
        else if (done) setNotice(done(res.count));
      } catch {
        setError("Not saved. The server could not be reached, so your last change was undone.");
      }
    });
  }
  const commit = (patch: Patch) => {
    if (patch.targets.length) run(patch, () => paint(patch.targets, patch.status));
  };
  return { cells, error, notice, run, commit };
}

export function Board({
  days,
  members,
  entries,
  year,
  today,
}: {
  days: Day[];
  members: Person[];
  entries: PresenceEntry[];
  year: PresenceCount[];
  today: string;
}) {
  const marks = useMarks(entries);
  const [brush, setBrush] = useState<Brush>("office");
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
    const who = members.find((m) => m.id === memberId)?.name;
    marks.run(
      null,
      () => bookRange(memberId, from, to, status),
      (n) =>
        status
          ? `Marked ${plural(n, "working day")} as ${PRESENCE_META[status].label.toLowerCase()} for ${who}.`
          : `Cleared ${plural(n, "working day")} for ${who}.`,
    );
  }
  const named = namedDays(days);
  const markEveryone = () =>
    marks.run(null, markOfficeToday, (n) =>
      n ? `Marked ${plural(n, "person", "people")} in the office today.` : "Everyone is already marked for today.",
    );

  return (
    <div className="space-y-4">
      <Panel>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <BrushBar brush={brush} onPick={setBrush} />
          <Button disabled={!days.some((d) => d.today && d.working)} onClick={markEveryone}>
            Mark everyone in the office today
          </Button>
        </div>
        <p className="mb-3 text-sm text-dim">
          Pick a brush, then click or drag across days. Keys: arrows move, O, R, V, S and L set a status, Backspace
          clears.
        </p>
        <div aria-live="polite">
          {marks.error && (
            <p role="alert" className="mb-3 rounded-md border-2 border-accent px-3 py-2 font-medium">
              {marks.error}
            </p>
          )}
          {marks.notice && <p className="mb-3 rounded-md bg-sunk px-3 py-2">{marks.notice}</p>}
        </div>
        <RollCall days={days} members={members} cells={cells} brush={brush} stroke={stroke} onCommit={marks.commit} />
        {named.length > 0 && (
          <ul aria-label="Holidays this month" className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {named.map((n) => (
              <li key={n.from} className="min-w-0 break-words">
                <span className="text-dim">
                  {n.from === n.to ? formatDay(n.from) : `${formatDay(n.from)} – ${formatDay(n.to)}`}
                </span>{" "}
                {n.name}
                {n.off && <span className="text-dim"> (day off)</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-sm text-dim">Shaded columns are weekends and holidays. The orange column is today.</p>
      </Panel>

      <RangeForm members={members} today={today} onBook={book} />
      <Totals days={days} members={members} cells={cells} year={year} today={today} />
    </div>
  );
}
