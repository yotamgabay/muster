"use client";
import { type KeyboardEvent, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { Button, Field, Fold, inputClass, Panel, PRESENCE_META } from "@/components/ui";
import { PRESENCE, type PresenceCount, type PresenceEntry, type PresenceStatus } from "@/lib/types";
import { bookRange, markOfficeToday, paint, type Result } from "./actions";

export interface Day {
  day: string;
  num: number;
  initial: string;
  long: string;
  working: boolean;
  holiday: string | null;
  today: boolean;
}
type Person = { id: number; name: string };
type Brush = PresenceStatus | null;
type Cells = Record<string, PresenceStatus | undefined>;
type Pos = { r: number; c: number };
type Patch = { keys: string[]; status: Brush };

/** Letter colour per status. Yellow needs dark ink in the light theme. */
const LETTER: Record<PresenceStatus, string> = {
  office: "text-panel",
  remote: "text-panel",
  vacation: "text-ink dark:text-panel",
  sick: "text-panel",
  other: "text-panel",
};
const KEYS: Record<string, Brush> = {
  o: "office",
  r: "remote",
  v: "vacation",
  s: "sick",
  l: "other",
  backspace: null,
  delete: null,
};
const keyOf = (memberId: number, day: string) => `${memberId}:${day}`;

function apply(cells: Cells, { keys, status }: Patch): Cells {
  const next = { ...cells };
  for (const k of keys)
    if (status) next[k] = status;
    else delete next[k];
  return next;
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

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
  const saved = useMemo(
    () => Object.fromEntries(entries.map((e) => [keyOf(e.memberId, e.day), e.status])) as Cells,
    [entries],
  );
  const [optimistic, addOptimistic] = useOptimistic(saved, apply);
  const [, startTransition] = useTransition();
  const [brush, setBrush] = useState<Brush>("office");
  const [draft, setDraft] = useState<Patch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [focus, setFocus] = useState<Pos>(() => ({
    r: 0,
    c: Math.max(
      0,
      days.findIndex((d) => d.today),
    ),
  }));

  const cells = draft ? apply(optimistic, draft) : optimistic;
  const stroke = useRef<{ keys: Set<string>; last: Pos; status: Brush } | null>(null);
  const pointer = useRef("mouse");
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);

  // On narrow screens the month does not fit, so start with today in view.
  useEffect(() => {
    const box = scroller.current;
    const head = box?.querySelector<HTMLElement>("[data-today]");
    if (box && head) box.scrollLeft = Math.max(0, head.offsetLeft - box.clientWidth * 0.66);
  }, []);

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
  function commit(keys: string[], status: Brush) {
    if (!keys.length) return;
    const list = keys.map((k) => {
      const [id, day] = k.split(":");
      return { memberId: Number(id), day: day! };
    });
    run({ keys, status }, () => paint(list, status));
  }
  /** Statuses only go on working days; clearing works anywhere. */
  const paintable = (c: number, status: Brush) => status === null || days[c]!.working;
  const changes = (k: string, status: Brush) => (cells[k] ?? null) !== status;

  function extend(to: Pos) {
    const s = stroke.current;
    if (!s) return;
    // Fill the block between the last cell and this one, so a fast drag leaves no gaps.
    for (let r = Math.min(s.last.r, to.r); r <= Math.max(s.last.r, to.r); r++)
      for (let c = Math.min(s.last.c, to.c); c <= Math.max(s.last.c, to.c); c++) {
        const k = keyOf(members[r]!.id, days[c]!.day);
        if (paintable(c, s.status) && changes(k, s.status)) s.keys.add(k);
      }
    s.last = to;
    setDraft({ keys: [...s.keys], status: s.status });
  }
  function finish() {
    const s = stroke.current;
    if (!s) return;
    stroke.current = null;
    setDraft(null);
    commit([...s.keys], s.status);
  }
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  useEffect(() => {
    const up = () => finishRef.current();
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  function moveTo(r: number, c: number) {
    const next = { r: Math.max(0, Math.min(members.length - 1, r)), c: Math.max(0, Math.min(days.length - 1, c)) };
    setFocus(next);
    const el = table.current?.querySelector<HTMLButtonElement>(`[data-pos="${next.r}:${next.c}"]`);
    el?.focus();
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function onKey(e: KeyboardEvent, r: number, c: number) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const arrows: Record<string, [number, number]> = {
      arrowleft: [r, c - 1],
      arrowright: [r, c + 1],
      arrowup: [r - 1, c],
      arrowdown: [r + 1, c],
      home: [r, 0],
      end: [r, days.length - 1],
    };
    if (arrows[k]) {
      e.preventDefault();
      moveTo(...arrows[k]);
    } else if (k in KEYS) {
      e.preventDefault();
      const status = KEYS[k]!;
      const id = keyOf(members[r]!.id, days[c]!.day);
      if (paintable(c, status) && changes(id, status)) commit([id], status);
    }
  }

  const brushes: Brush[] = [...PRESENCE, null];

  return (
    <div className="space-y-4">
      <Panel>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Brush" className="flex flex-wrap gap-2">
            {brushes.map((b) => (
              <button
                key={b ?? "clear"}
                type="button"
                aria-pressed={brush === b}
                onClick={() => setBrush(b)}
                className={`inline-flex min-h-10 items-center gap-2 rounded-md border px-2.5 font-medium ${brush === b ? "border-ink bg-sunk ring-1 ring-ink" : "border-line hover:border-ink"}`}
              >
                <span
                  aria-hidden
                  className={`grid size-6 place-items-center rounded-sm text-sm ${b ? `${PRESENCE_META[b].bg} ${LETTER[b]}` : "border border-dim"}`}
                >
                  {b ? PRESENCE_META[b].letter : ""}
                </span>
                {b ? PRESENCE_META[b].label : "Clear"}
              </button>
            ))}
          </div>
          <Button
            disabled={!days.some((d) => d.today && d.working)}
            onClick={() =>
              run(null, markOfficeToday, (n) =>
                n
                  ? `Marked ${n === 1 ? "1 person" : `${n} people`} in the office today.`
                  : "Everyone is already marked for today.",
              )
            }
          >
            Mark everyone in the office today
          </Button>
        </div>
        <p className="mb-3 text-sm text-dim">
          Pick a brush, then click or drag across days. Keys: arrows move, O, R, V, S and L set a status, Backspace
          clears.
        </p>
        <div aria-live="polite">
          {error && (
            <p role="alert" className="mb-3 rounded-md border-2 border-accent px-3 py-2 font-medium">
              {error}
            </p>
          )}
          {notice && <p className="mb-3 rounded-md bg-sunk px-3 py-2">{notice}</p>}
        </div>

        <div
          ref={scroller}
          className="relative overflow-x-auto overscroll-x-contain pb-2 [--cell:38px] [--name:112px] lg:[--cell:26px] lg:[--name:140px]"
        >
          <table
            ref={table}
            role="grid"
            aria-label="Roll call"
            className="w-full table-fixed select-none border-separate border-spacing-0"
            style={{ minWidth: `calc(var(--name) + ${days.length} * var(--cell))` }}
          >
            <colgroup>
              <col style={{ width: "var(--name)" }} />
              {days.map((d) => (
                <col key={d.day} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-10 bg-panel text-left text-sm font-medium text-dim">
                  Person
                </th>
                {days.map((d) => (
                  <th
                    key={d.day}
                    scope="col"
                    data-today={d.today || undefined}
                    title={d.holiday ? `${d.long}: ${d.holiday}` : d.long}
                    className={`px-0 pb-1 text-center text-xs font-normal ${d.working ? "" : "bg-sunk text-dim"}`}
                  >
                    <span className="block text-dim">{d.initial}</span>
                    <span
                      className={`mx-auto block w-6 rounded-sm text-sm tabular-nums ${d.today ? "bg-accent font-medium text-panel" : ""}`}
                    >
                      {d.num}
                    </span>
                    <span className="sr-only">
                      {d.long}
                      {d.today ? ", today" : ""}
                      {d.holiday ? `, ${d.holiday}` : ""}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody
              onPointerLeave={() => {
                if (stroke.current) setDraft({ keys: [...stroke.current.keys], status: stroke.current.status });
              }}
            >
              {members.map((m, r) => (
                <tr key={m.id}>
                  <th
                    scope="row"
                    title={m.name}
                    className="sticky left-0 z-10 bg-panel pr-2 text-left text-sm font-medium leading-tight"
                  >
                    <span className="line-clamp-2 break-words">{m.name}</span>
                  </th>
                  {days.map((d, c) => {
                    const id = keyOf(m.id, d.day);
                    const status = cells[id];
                    const meta = status ? PRESENCE_META[status] : null;
                    return (
                      <td
                        key={d.day}
                        className={`p-0 ${d.working ? "" : "bg-sunk"} ${d.today ? "border-x-2 border-accent" : ""} ${d.today && r === members.length - 1 ? "border-b-2" : ""}`}
                      >
                        <button
                          type="button"
                          data-pos={`${r}:${c}`}
                          data-cell={id}
                          tabIndex={focus.r === r && focus.c === c ? 0 : -1}
                          aria-label={`${m.name}, ${d.long}: ${meta?.label ?? (d.working ? "not marked" : (d.holiday ?? "day off"))}`}
                          onFocus={() => setFocus({ r, c })}
                          onKeyDown={(e) => onKey(e, r, c)}
                          onPointerDown={(e) => {
                            pointer.current = e.pointerType;
                            // Touch keeps its swipe for scrolling; a tap arrives as a click.
                            if (e.pointerType === "touch" || e.button !== 0) return;
                            e.preventDefault();
                            e.currentTarget.focus({ preventScroll: true });
                            stroke.current = { keys: new Set(), last: { r, c }, status: brush };
                            extend({ r, c });
                          }}
                          onPointerEnter={(e) => {
                            if (!stroke.current) return;
                            if (e.buttons & 1) extend({ r, c });
                            else finish();
                          }}
                          onClick={(e) => {
                            // Mouse clicks are already handled on pointer down. This covers taps, Enter and space.
                            if (
                              (e.detail === 0 || pointer.current === "touch") &&
                              paintable(c, brush) &&
                              changes(id, brush)
                            )
                              commit([id], brush);
                          }}
                          className={`block h-10 w-full px-px py-0.5 focus-visible:relative focus-visible:z-[5] focus-visible:outline-offset-0 ${d.working ? "cursor-pointer" : "cursor-default"}`}
                        >
                          <span
                            aria-hidden
                            className={`grid size-full place-items-center rounded-sm text-sm font-medium ${meta ? `${meta.bg} ${LETTER[status!]} ${d.working ? "" : "opacity-60"}` : d.working ? "border border-line" : ""}`}
                          >
                            {meta?.letter}
                          </span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-sm text-dim">Shaded columns are weekends and holidays. The orange column is today.</p>
      </Panel>

      <RangeForm
        members={members}
        today={today}
        onBook={(id, from, to, status) =>
          run(
            null,
            () => bookRange(id, from, to, status),
            (n) => {
              const who = members.find((m) => m.id === id)?.name;
              return status
                ? `Marked ${plural(n, "working day")} as ${PRESENCE_META[status].label.toLowerCase()} for ${who}.`
                : `Cleared ${plural(n, "working day")} for ${who}.`;
            },
          )
        }
      />
      <Totals days={days} members={members} cells={cells} year={year} today={today} />
    </div>
  );
}

function Totals({
  days,
  members,
  cells,
  year,
  today,
}: {
  days: Day[];
  members: Person[];
  cells: Cells;
  year: PresenceCount[];
  today: string;
}) {
  return (
    <Fold title="Totals per person" note="This month and the last 12 months">
      <ul className="divide-y divide-line">
        {members.map((m) => {
          const counts = { office: 0, remote: 0, vacation: 0, sick: 0, other: 0 };
          let unmarked = 0;
          for (const d of days) {
            if (!d.working) continue;
            const s = cells[keyOf(m.id, d.day)];
            if (s) counts[s]++;
            else if (d.day <= today) unmarked++;
          }
          const long = year.find((y) => y.memberId === m.id);
          return (
            <li key={m.id} className="py-3 first:pt-0 last:pb-0">
              <p className="font-medium">{m.name}</p>
              <dl className="mt-1 grid grid-cols-3 gap-x-3 gap-y-1 text-sm sm:grid-cols-6">
                {[
                  ...PRESENCE.map((s) => [s === "other" ? "Other" : PRESENCE_META[s].label, counts[s]] as const),
                  ["Unmarked", unmarked] as const,
                ].map(([label, n]) => (
                  <div key={label} className="flex items-baseline gap-1.5">
                    <dt className="text-dim">{label}</dt>
                    <dd className="font-medium tabular-nums">{n}</dd>
                  </div>
                ))}
              </dl>
              {long && (
                <p className="mt-1 text-sm text-dim">
                  12 months:{" "}
                  {PRESENCE.map(
                    (s) => `${s === "other" ? "other" : PRESENCE_META[s].label.toLowerCase()} ${long.counts[s]}`,
                  ).join(", ")}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Fold>
  );
}

function RangeForm({
  members,
  today,
  onBook,
}: {
  members: Person[];
  today: string;
  onBook: (memberId: number, from: string, to: string, status: Brush) => void;
}) {
  const [person, setPerson] = useState(members[0]!.id);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<PresenceStatus | "clear">("vacation");
  return (
    <Panel title="Book time off" note="Fills working days only.">
      <form
        className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          onBook(person, from, to, status === "clear" ? null : status);
        }}
      >
        <Field label="Person" htmlFor="range-person">
          <select
            id="range-person"
            className={inputClass}
            value={person}
            onChange={(e) => setPerson(Number(e.target.value))}
          >
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status" htmlFor="range-status">
          <select
            id="range-status"
            className={inputClass}
            value={status}
            onChange={(e) => setStatus(e.target.value as PresenceStatus | "clear")}
          >
            {PRESENCE.map((s) => (
              <option key={s} value={s}>
                {PRESENCE_META[s].label}
              </option>
            ))}
            <option value="clear">Clear</option>
          </select>
        </Field>
        <Field label="From" htmlFor="range-from">
          <input
            id="range-from"
            type="date"
            required
            className={inputClass}
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              if (e.target.value > to) setTo(e.target.value);
            }}
          />
        </Field>
        <Field label="To" htmlFor="range-to">
          <input
            id="range-to"
            type="date"
            required
            min={from}
            className={inputClass}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
        <Button type="submit" kind="primary" className="sm:col-span-2 xl:col-span-1">
          Book days
        </Button>
      </form>
    </Panel>
  );
}
