"use client";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { Bar } from "@/components/charts";
import { Initials } from "@/components/shell-context";
import { useStrings } from "@/components/strings";
import { TrendChart } from "@/components/trend-chart";
import type { ChatView, Source } from "@/lib/ask-chat";
import { formatDay } from "@/lib/dates";

/** One question and its answer. */
export interface Turn {
  q: string;
  a: string;
  sources: Source[];
  views: ChatView[];
}

type View<T extends ChatView["type"]> = Extract<ChatView, { type: T }>;
type Cell = View<"table">["rows"][number]["cells"][number];

const SHOWN = 10;

/** A link to a page of the app or to another site, in a new tab. */
function To({
  href,
  className = "underline underline-offset-2",
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return href.startsWith("/") && !href.startsWith("//") ? (
    <Link href={href} className={className}>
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
const cellText = (v: Cell, yes: string, no: string) =>
  v === null || v === "" ? "–" : typeof v === "boolean" ? (v ? yes : no) : String(v);

/** Numbers by size, everything else as text; an empty cell goes last either way. */
function compare(a: Cell, b: Cell, dir: 1 | -1): number {
  const none = (v: Cell) => v === null || v === "";
  if (none(a) || none(b)) return Number(none(a)) - Number(none(b));
  if (typeof a === "number" && typeof b === "number") return (a - b) * dir;
  return String(a).localeCompare(String(b)) * dir;
}

function Table({ view }: { view: View<"table"> }) {
  const t = useStrings().ask;
  const [sort, setSort] = useState<{ column: number; dir: 1 | -1 } | null>(null);
  // When the first column is the row's own name it carries the link; otherwise the name is put in front.
  const named = view.rows.every((r) => r.cells[0] === r.label);
  const rows = sort
    ? [...view.rows].sort((a, b) => compare(a.cells[sort.column] ?? null, b.cells[sort.column] ?? null, sort.dir))
    : view.rows;
  const title = (c: string) => t.field(c) ?? heading(c);
  return (
    <div className="max-h-72 overflow-auto rounded-md border border-line">
      <table className="w-full text-start text-sm">
        <thead className="bg-sunk">
          <tr>
            {!named && <th className="px-2 py-1 font-medium">{t.item}</th>}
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
                    {title(c)}
                    {sort?.column === i ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
                  </button>
                ) : (
                  title(c)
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
                  <To href={r.href}>
                    <bdi>{r.label}</bdi>
                  </To>
                </td>
              )}
              {r.cells.map((v, i) => (
                <td key={view.columns[i]} className="px-2 py-1">
                  {named && i === 0 ? (
                    <To href={r.href}>
                      <bdi>{cellText(v, t.yes, t.no)}</bdi>
                    </To>
                  ) : (
                    <bdi>{cellText(v, t.yes, t.no)}</bdi>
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

function useMeasureName(measure: string): string {
  const t = useStrings().ask;
  return measure === "count" ? t.count : (t.field(measure) ?? heading(measure));
}

function Bars({ view }: { view: View<"bar"> }) {
  const max = Math.max(0, ...view.points.map((p) => p.value));
  const name = useMeasureName(view.measure);
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 text-xs text-dim">{name}</figcaption>
      <ul className="grid max-h-72 gap-1 overflow-y-auto text-sm">
        {view.points.map((p) => (
          <li key={p.label} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
            {p.href ? (
              <To href={p.href} className="truncate underline underline-offset-2">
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
            <span className="text-end tabular-nums">{Math.round(p.value * 10) / 10}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Line({ view }: { view: View<"line"> }) {
  const name = useMeasureName(view.measure);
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
function Rows({ view }: { view: View<"list"> | View<"timeline"> }) {
  const strings = useStrings();
  const [all, setAll] = useState(false);
  const rows: { label: string; href: string; date?: string }[] = view.rows;
  const rest = rows.length - SHOWN;
  return (
    <div className="text-sm">
      <ul className="grid gap-1">
        {(all ? rows : rows.slice(0, SHOWN)).map((r, n) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id of their own and keep no state.
          <li key={n} className="flex min-w-0 items-baseline gap-3">
            {r.date && (
              <span className="w-16 shrink-0 text-xs text-dim tabular-nums">
                {formatDay(r.date, undefined, strings.today.fresh.locale)}
              </span>
            )}
            <To href={r.href} className="min-w-0 break-words underline underline-offset-2">
              <bdi>{r.label}</bdi>
            </To>
          </li>
        ))}
      </ul>
      {!all && rest > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-dim underline underline-offset-2">
          {strings.ask.more(rest)}
        </button>
      )}
    </div>
  );
}

function Card({ view }: { view: View<"card"> }) {
  const t = useStrings().ask;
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
      <To href={row.href}>{t.openCard}</To>
    </div>
  );
}

function Shown({ view }: { view: ChatView }) {
  switch (view.type) {
    case "table":
      return <Table view={view} />;
    case "bar":
      return <Bars view={view} />;
    case "line":
      return <Line view={view} />;
    case "card":
      return <Card view={view} />;
    default:
      return <Rows view={view} />;
  }
}

/**
 * One question and the model's answer: its words as plain text (never HTML or markdown), its views, and one row per
 * source under "Where this comes from". Presentational.
 */
export function ChatAnswer({ turn }: { turn: Turn }) {
  const t = useStrings().ask;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <p dir="auto" className="text-xl font-semibold [overflow-wrap:anywhere]">
        {turn.q}
      </p>
      <p dir="auto" className="max-w-[62ch] text-lg leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere]">
        {turn.a}
      </p>
      {turn.views.map((v, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the views of one answer never change.
        <Shown key={i} view={v} />
      ))}
      {turn.sources.length > 0 && (
        <div>
          <h2 className="mb-2 text-[15px] font-semibold">{t.from}</h2>
          <ul>
            {turn.sources.map((s, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two sources can share a page and a name.
              <li key={i} dir="auto" className="border-t border-line py-[11px] text-dim [overflow-wrap:anywhere]">
                <To href={s.href} className="block hover:text-ink">
                  <bdi>{s.label}</bdi>
                </To>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
