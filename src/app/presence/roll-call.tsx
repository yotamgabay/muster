import { type ComponentProps, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { PRESENCE_META } from "@/components/ui";
import type { PresenceStatus } from "@/lib/types";
import type { Words } from "./board";
import { type Brush, type Cells, type Day, keyOf, LETTER, type Patch, type Person, paintable } from "./cells";
import type { Pos, useStroke } from "./use-stroke";

const KEYS: Record<string, Brush> = {
  o: "office",
  r: "remote",
  v: "vacation",
  s: "sick",
  l: "other",
  backspace: null,
  delete: null,
};

/** The month grid: people down, days across. */
export function RollCall({
  days,
  members,
  cells,
  brush,
  stroke,
  onCommit,
  words: w,
  presence,
  notMarked,
}: {
  days: Day[];
  members: Person[];
  cells: Cells;
  brush: Brush;
  stroke: ReturnType<typeof useStroke>;
  onCommit: (patch: Patch) => void;
  words: Words;
  presence: Record<PresenceStatus, string>;
  notMarked: string;
}) {
  const [focus, setFocus] = useState<Pos>(() => ({
    r: 0,
    c: Math.max(
      0,
      days.findIndex((d) => d.today),
    ),
  }));
  // The team can shrink under us, and one cell must stay reachable with Tab.
  const focusRow = Math.min(focus.r, members.length - 1);
  const pointer = useRef("mouse");
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);

  // On narrow screens the month does not fit, so start with today in view.
  useEffect(() => {
    const box = scroller.current;
    const head = box?.querySelector<HTMLElement>("[data-today]");
    if (box && head) box.scrollLeft = Math.max(0, head.offsetLeft - box.clientWidth * 0.66);
  }, []);

  function moveTo(r: number, c: number) {
    const next = { r: Math.max(0, Math.min(members.length - 1, r)), c: Math.max(0, Math.min(days.length - 1, c)) };
    setFocus(next);
    const el = table.current?.querySelector<HTMLButtonElement>(`[data-pos="${next.r}:${next.c}"]`);
    el?.focus();
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  /** One square, from a tap or a key. */
  function set(member: Person, day: Day, status: Brush) {
    if (paintable(day, status) && (cells[keyOf(member.id, day.day)] ?? null) !== status)
      onCommit({ targets: [{ memberId: member.id, day: day.day }], status });
  }
  function onKey(e: KeyboardEvent, { r, c }: Pos, member: Person, day: Day) {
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
    const arrow = arrows[k];
    const status = KEYS[k];
    if (arrow) {
      e.preventDefault();
      moveTo(...arrow);
    } else if (status !== undefined) {
      e.preventDefault();
      set(member, day, status);
    }
  }

  return (
    <div
      ref={scroller}
      dir="ltr"
      className="relative overflow-x-auto overscroll-x-contain pb-2 [--cell:38px] [--name:112px] lg:[--cell:26px] lg:[--name:140px]"
    >
      <table
        ref={table}
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: ARIA grid pattern, arrow keys move between cells
        role="grid"
        aria-label={w.rollCall}
        aria-keyshortcuts="O R V S L Backspace Delete"
        className="w-full table-fixed select-none border-separate border-spacing-0"
        style={{ minWidth: `calc(var(--name) + ${days.length} * var(--cell))` }}
      >
        <colgroup>
          <col style={{ width: "var(--name)" }} />
          {days.map((d) => (
            <col key={d.day} />
          ))}
        </colgroup>
        <Head days={days} words={w} />
        <tbody>
          {members.map((m, r) => (
            <tr key={m.id}>
              <th
                scope="row"
                title={m.name}
                className="sticky left-0 z-10 bg-panel pr-2 text-left text-sm font-medium leading-tight"
              >
                <span className="line-clamp-2 break-words">{m.name}</span>
              </th>
              {days.map((d, c) => (
                <Square
                  key={d.day}
                  member={m}
                  day={d}
                  status={cells[keyOf(m.id, d.day)]}
                  lastRow={r === members.length - 1}
                  words={w}
                  presence={presence}
                  notMarked={notMarked}
                  data-pos={`${r}:${c}`}
                  tabIndex={focusRow === r && focus.c === c ? 0 : -1}
                  onFocus={() => setFocus({ r, c })}
                  onKeyDown={(e) => onKey(e, { r, c }, m, d)}
                  onPointerDown={(e) => {
                    pointer.current = e.pointerType;
                    // Touch keeps its swipe for scrolling; a tap arrives as a click.
                    if (e.pointerType === "touch" || e.button !== 0) return;
                    e.preventDefault();
                    e.currentTarget.focus({ preventScroll: true });
                    stroke.begin({ r, c }, brush);
                  }}
                  onPointerEnter={(e) => {
                    if (!stroke.dragging()) return;
                    if (e.buttons & 1) stroke.extend({ r, c });
                    else stroke.finish();
                  }}
                  onClick={(e) => {
                    // Mouse clicks are already handled on pointer down. This covers taps, Enter and space.
                    if (e.detail === 0 || pointer.current === "touch") set(m, d, brush);
                  }}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Head({ days, words: w }: { days: Day[]; words: Words }) {
  return (
    <thead>
      <tr>
        <th scope="col" className="sticky left-0 z-10 bg-panel text-left text-sm font-medium text-dim">
          {w.person}
        </th>
        {days.map((d) => (
          <th
            key={d.day}
            scope="col"
            data-today={d.today || undefined}
            title={(d.holiday ?? d.label) ? `${d.long}: ${d.holiday ?? d.label}` : d.long}
            className={`px-0 pb-1 text-center text-xs font-normal ${d.working ? "" : "bg-sunk text-dim"}`}
          >
            <span className="block text-dim">{d.initial}</span>
            <span
              className={`mx-auto block w-6 rounded-sm text-sm tabular-nums ${d.today ? "bg-brand font-medium text-on-brand" : ""}`}
            >
              {d.num}
            </span>
            <span className="sr-only">
              {d.long}
              {d.today ? `, ${w.todaySr}` : ""}
              {(d.holiday ?? d.label) ? `, ${d.holiday ?? d.label}` : ""}
            </span>
          </th>
        ))}
      </tr>
    </thead>
  );
}

function Square({
  member,
  day,
  status,
  lastRow,
  words: w,
  presence,
  notMarked,
  ...button
}: ComponentProps<"button"> & {
  member: Person;
  day: Day;
  status: Brush | undefined;
  lastRow: boolean;
  words: Words;
  presence: Record<PresenceStatus, string>;
  notMarked: string;
}) {
  const unmarked = day.working ? notMarked.toLowerCase() : (day.holiday ?? w.dayOff);
  let look = day.working ? "border border-line" : "";
  if (status) look = `${PRESENCE_META[status].bg} ${LETTER[status]} ${day.working ? "" : "opacity-60"}`;
  return (
    <td
      className={`p-0 ${day.working ? "" : "bg-sunk"} ${day.today ? "border-x-2 border-brand" : ""} ${day.today && lastRow ? "border-b-2 border-brand" : ""}`}
    >
      <button
        {...button}
        type="button"
        data-cell={keyOf(member.id, day.day)}
        aria-label={`${member.name}, ${day.long}: ${status ? presence[status] : unmarked}`}
        className={`block h-10 w-full px-px py-0.5 focus-visible:relative focus-visible:z-[5] focus-visible:outline-offset-0 ${day.working ? "cursor-pointer" : "cursor-default"}`}
      >
        <span aria-hidden className={`grid size-full place-items-center rounded-sm text-sm font-medium ${look}`}>
          {status ? PRESENCE_META[status].letter : null}
        </span>
      </button>
    </td>
  );
}
