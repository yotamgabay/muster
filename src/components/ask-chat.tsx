"use client";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { Bar } from "@/components/charts";
import { Initials } from "@/components/shell-context";
import { TrendChart } from "@/components/trend-chart";
import type { ChatView, Source } from "@/lib/ask-chat";
import { formatDay } from "@/lib/dates";

/** One question and its answer, as the panel keeps it while it is open. */
export interface Turn {
  q: string;
  a: string;
  sources: Source[];
  views: ChatView[];
}

type View<T extends ChatView["type"]> = Extract<ChatView, { type: T }>;
type Cell = View<"table">["rows"][number]["cells"][number];

const SHOWN = 10;

/** A link to a page of the app (which closes the dialog) or to another site, in a new tab. */
function To({
  href,
  onClose,
  className = "underline underline-offset-2",
  children,
}: {
  href: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  return href.startsWith("/") && !href.startsWith("//") ? (
    <Link href={href} onClick={onClose} className={className}>
      {children}
    </Link>
  ) : (
    <a href={href} target="_blank" rel="noreferrer" className={className}>
      {children}
    </a>
  );
}

/** A field name as a heading: "blockedSince" reads "Blocked since". */
const heading = (field: string) => {
  const words = field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const cellText = (v: Cell) => (v === null || v === "" ? "–" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));

/** Numbers by size, everything else as text; an empty cell goes last either way. */
function compare(a: Cell, b: Cell, dir: 1 | -1): number {
  const none = (v: Cell) => v === null || v === "";
  if (none(a) || none(b)) return Number(none(a)) - Number(none(b));
  if (typeof a === "number" && typeof b === "number") return (a - b) * dir;
  return String(a).localeCompare(String(b)) * dir;
}

function Table({ view, onClose }: { view: View<"table">; onClose: () => void }) {
  const [sort, setSort] = useState<{ column: number; dir: 1 | -1 } | null>(null);
  // When the first column is the row's own name it carries the link; otherwise the name is put in front.
  const named = view.rows.every((r) => r.cells[0] === r.label);
  const rows = sort
    ? [...view.rows].sort((a, b) => compare(a.cells[sort.column] ?? null, b.cells[sort.column] ?? null, sort.dir))
    : view.rows;
  return (
    <div className="max-h-72 overflow-auto rounded-md border border-line">
      <table className="w-full text-left text-sm">
        <thead className="bg-sunk">
          <tr>
            {!named && <th className="px-2 py-1 font-medium">Item</th>}
            {view.columns.map((c, i) => (
              <th
                key={c}
                aria-sort={sort?.column === i ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
                className="whitespace-nowrap px-2 py-1 font-medium"
              >
                {view.sortable ? (
                  <button
                    type="button"
                    onClick={() => setSort({ column: i, dir: sort?.column === i && sort.dir === 1 ? -1 : 1 })}
                    className="font-medium"
                  >
                    {heading(c)}
                    {sort?.column === i ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
                  </button>
                ) : (
                  heading(c)
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id of their own and keep no state.
            <tr key={n} className="border-t border-line align-top">
              {!named && (
                <td className="px-2 py-1">
                  <To href={r.href} onClose={onClose}>
                    <bdi>{r.label}</bdi>
                  </To>
                </td>
              )}
              {r.cells.map((v, i) => (
                <td key={view.columns[i]} className="px-2 py-1">
                  {named && i === 0 ? (
                    <To href={r.href} onClose={onClose}>
                      <bdi>{cellText(v)}</bdi>
                    </To>
                  ) : (
                    <bdi>{cellText(v)}</bdi>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const measureName = (measure: string) => (measure === "count" ? "Count" : heading(measure));

function Bars({ view, onClose }: { view: View<"bar">; onClose: () => void }) {
  const max = Math.max(0, ...view.points.map((p) => p.value));
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 text-xs text-dim">{measureName(view.measure)}</figcaption>
      <ul className="grid max-h-72 gap-1 overflow-y-auto text-sm">
        {view.points.map((p) => (
          <li key={p.label} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
            {p.href ? (
              <To href={p.href} onClose={onClose} className="truncate underline underline-offset-2">
                <bdi>{p.label}</bdi>
              </To>
            ) : (
              <bdi className="truncate">{p.label}</bdi>
            )}
            <Bar
              segments={[{ value: p.value, color: "bg-brand", title: `${p.label}: ${p.value}` }]}
              max={max}
              label={`${p.label}: ${p.value}`}
              className="h-3"
            />
            <span className="text-right tabular-nums">{Math.round(p.value * 10) / 10}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Line({ view }: { view: View<"line"> }) {
  const name = measureName(view.measure);
  return (
    <div className="min-w-0">
      <p className="text-xs text-dim">{name}</p>
      <TrendChart
        days={view.points.map((p) => p.label)}
        series={[{ name, values: view.points.map((p) => p.value), tone: "main" }]}
        unit=""
        label={name}
        daily
      />
    </div>
  );
}

/** A list or a timeline: the first 10, then the rest on request. */
function Rows({ view, onClose }: { view: View<"list"> | View<"timeline">; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const rows: { label: string; href: string; date?: string }[] = view.rows;
  const rest = rows.length - SHOWN;
  return (
    <div className="text-sm">
      <ul className="grid gap-1">
        {(all ? rows : rows.slice(0, SHOWN)).map((r, n) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id of their own and keep no state.
          <li key={n} className="flex min-w-0 items-baseline gap-3">
            {r.date && <span className="w-16 shrink-0 text-xs text-dim tabular-nums">{formatDay(r.date)}</span>}
            <To href={r.href} onClose={onClose} className="min-w-0 break-words underline underline-offset-2">
              <bdi>{r.label}</bdi>
            </To>
          </li>
        ))}
      </ul>
      {!all && rest > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-dim underline underline-offset-2">
          {rest} more
        </button>
      )}
    </div>
  );
}

function Card({ view, onClose }: { view: View<"card">; onClose: () => void }) {
  const { row } = view;
  const person = row.ref.startsWith("person:");
  const title = String((person ? row.name : row.title) ?? row.label);
  const status = String((person ? row.role : row.status) ?? "");
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-md border border-line p-3 text-sm">
      {person ? <Initials name={title} /> : <span className="shrink-0 font-medium">{String(row.key ?? "")}</span>}
      <span className="min-w-0 flex-1 break-words">
        <bdi className="block">{title}</bdi>
        {status && <bdi className="block text-xs text-dim">{status}</bdi>}
      </span>
      <To href={row.href} onClose={onClose}>
        Open
      </To>
    </div>
  );
}

function Shown({ view, onClose }: { view: ChatView; onClose: () => void }) {
  switch (view.type) {
    case "table":
      return <Table view={view} onClose={onClose} />;
    case "bar":
      return <Bars view={view} onClose={onClose} />;
    case "line":
      return <Line view={view} />;
    case "card":
      return <Card view={view} onClose={onClose} />;
    default:
      return <Rows view={view} onClose={onClose} />;
  }
}

/** The questions and answers of this opening. The model's words are shown as plain text, never as HTML or markdown. */
export function AskChat({ turns, onClose }: { turns: Turn[]; onClose: () => void }) {
  return (
    <ol className="grid gap-5">
      {turns.map((t, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: turns are only ever added at the end.
        <li key={n} className="grid min-w-0 gap-2">
          <p dir="auto" className="text-sm font-semibold break-words">
            {t.q}
          </p>
          <p dir="auto" className="text-[15px] break-words whitespace-pre-wrap">
            {t.a}
          </p>
          {t.views.map((v, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the views of one answer never change.
            <Shown key={i} view={v} onClose={onClose} />
          ))}
          {t.sources.length > 0 && (
            <ul aria-label="Sources" className="flex flex-wrap gap-2">
              {t.sources.map((s, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: two sources can share a page and a name.
                <li key={i} className="min-w-0 max-w-full">
                  <To
                    href={s.href}
                    onClose={onClose}
                    className="block max-w-64 truncate rounded-lg border border-line bg-panel px-2 py-1 text-xs hover:border-ink"
                  >
                    <bdi>{s.label}</bdi>
                  </To>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}
