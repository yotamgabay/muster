/** Hand-made HTML/SVG charts. Every value is also written out as text or in an accessible label. */
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDay, formatDays } from "@/lib/dates";
import { amount, type Unit } from "@/lib/metrics";
import type { IssueFlow, SizeRow, WeekPoint } from "@/lib/types";
import { type From, reviewFrom, SourceMark } from "./source";
import { Info, labelClass } from "./ui";

export function Legend({ items }: { items: [swatch: string, label: string][] }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-dim">
      {items.map(([swatch, label]) => (
        <li key={label} className="flex items-center gap-2">
          <span aria-hidden className={`inline-block ${swatch}`} />
          {label}
        </li>
      ))}
    </ul>
  );
}

/** One horizontal bar of adjacent segments on a shared scale of 0..max. */
export function Bar({
  segments,
  max,
  label,
  className = "h-4",
}: {
  segments: { value: number; color: string; title: string }[];
  max: number;
  label: string;
  className?: string;
}) {
  return (
    <div role="img" aria-label={label} className={`flex overflow-hidden rounded-sm bg-sunk ${className}`}>
      {segments.map(
        (s) =>
          s.value > 0 && (
            <span
              key={s.title}
              title={s.title}
              className={s.color}
              style={{ width: `${(s.value / (max || 1)) * 100}%` }}
            />
          ),
      )}
    </div>
  );
}

function Columns({
  points,
  value,
  format,
  color,
  height,
  describe,
}: {
  points: WeekPoint[];
  value: (p: WeekPoint) => number | null;
  format: (n: number) => string;
  color: string;
  height: string;
  describe: (p: WeekPoint) => string;
}) {
  const max = Math.max(0, ...points.map((p) => value(p) ?? 0));
  const every = Math.ceil(points.length / 6);
  return (
    <ol className="flex items-stretch gap-0.5 sm:gap-1">
      {points.map((p, i) => {
        const v = value(p);
        const text = `Week of ${formatDay(p.weekStart)}: ${describe(p)}`;
        // Centred when every column is labelled; otherwise right-aligned, except the first, which stays inside the left edge.
        const dateAlign = every === 1 ? "left-1/2 -translate-x-1/2" : i === 0 ? "left-0" : "right-0";
        return (
          <li key={p.weekStart} title={text} className="flex min-w-0 flex-1 flex-col">
            <span className="sr-only">{text}</span>
            <span aria-hidden className={`flex flex-col justify-end ${height}`}>
              <span
                className={`text-center text-xs tabular-nums text-dim ${points.length > 9 ? "hidden md:block" : ""}`}
              >
                {v === null ? "" : format(v)}
              </span>
              <span className={`block rounded-t-sm ${color}`} style={{ height: `${max && v ? (v / max) * 80 : 0}%` }} />
            </span>
            <span aria-hidden className="relative h-5 border-t border-line">
              {(points.length - 1 - i) % every === 0 && (
                <span className={`absolute top-0.5 whitespace-nowrap text-xs text-dim ${dateAlign}`}>
                  {formatDay(p.weekStart)}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** A unit's plural words. */
const UNIT_WORDS: Record<Unit, string> = { days: "estimated days", tickets: "tickets" };
const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** Two separate charts: work done and median cycle time never share an axis. */
export function WeeklyTrend({ points, unit }: { points: WeekPoint[]; unit: Unit }) {
  if (!points.some((p) => p.issues)) return <p className="text-dim">Nothing finished in this range.</p>;
  const words = UNIT_WORDS[unit];
  return (
    <div className="grid gap-6">
      <div>
        <h3 className="mb-2 text-sm font-medium">{words.charAt(0).toUpperCase() + words.slice(1)} finished per week</h3>
        <Columns
          points={points}
          value={(p) => p.points}
          format={(n) => String(oneDecimal(n))}
          color="bg-brand"
          height="h-32"
          describe={(p) =>
            unit === "tickets"
              ? `${amount(p.issues, unit)} finished`
              : `${amount(p.points, unit)}, ${p.issues} finished`
          }
        />
      </div>
      <div>
        <div className="mb-2 flex items-center gap-2">
          <h3 className="text-sm font-medium">Cycle time, days</h3>
          <Info>The first and last columns may be partial weeks.</Info>
        </div>
        <Columns
          points={points}
          value={(p) => p.medianCycle}
          format={(n) => n.toFixed(1)}
          color="bg-dim"
          height="h-20"
          describe={(p) =>
            p.issues === 0
              ? "no finished work"
              : p.medianCycle === null
                ? `no cycle time for the ${p.issues} finished`
                : `${p.medianCycle.toFixed(1)} days median cycle, ${p.issues} finished`
          }
        />
      </div>
    </div>
  );
}

/** Cycle time by ticket size. Counting tickets has no sizes, so there are no rows for it. */
export function SizeChart({ rows, unit }: { rows: SizeRow[]; unit: Unit }) {
  const max = Math.max(0, ...rows.map((r) => r.cycle.p85 ?? 0));
  return (
    <>
      {rows.some((r) => r.cycle.n > 0) && (
        <Legend
          items={[
            ["size-3 rounded-sm bg-brand", "Median"],
            ["size-3 rounded-sm bg-dim", "85th percentile"],
          ]}
        />
      )}
      <ul className="grid gap-3">
        {rows.map((r) => {
          const text = `${amount(r.points, unit)}: median ${formatDays(r.cycle.median)}, 85% within ${formatDays(r.cycle.p85)}`;
          return (
            <li key={r.points} className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-x-3">
              <span className="text-lg font-medium tabular-nums">
                {r.points}
                <span className="ml-1 text-sm font-normal text-dim">d</span>
              </span>
              {r.cycle.n === 0 ? (
                <p className="text-sm text-dim">No data</p>
              ) : (
                <div>
                  <Bar
                    className="h-3"
                    max={max}
                    label={text}
                    segments={[{ value: r.cycle.median ?? 0, color: "bg-brand", title: text }]}
                  />
                  <Bar
                    className="mt-0.5 h-1.5"
                    max={max}
                    label={text}
                    segments={[{ value: r.cycle.p85 ?? 0, color: "bg-dim", title: text }]}
                  />
                  <p className="mt-1 text-sm tabular-nums">
                    Median {formatDays(r.cycle.median)}, 85% within {formatDays(r.cycle.p85)}{" "}
                    <span className="text-dim">
                      {r.cycle.n < 5 ? `(only ${r.cycle.n} timed)` : `(${r.cycle.n} timed)`}
                    </span>
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function IssueLink({ flow }: { flow: IssueFlow }) {
  return (
    <a
      href={flow.issue.url}
      target="_blank"
      rel="noreferrer"
      className="whitespace-nowrap font-medium underline underline-offset-2"
    >
      {flow.issue.key}
    </a>
  );
}

/** Recently finished work. Scrolls inside its own box on narrow screens. */
export function FinishedTable({
  flows,
  names,
  jiraNames,
  unit,
}: {
  flows: (IssueFlow & { doneDay: string })[];
  names?: Map<number, string>;
  jiraNames?: Map<string, string>;
  unit: Unit;
}) {
  const size = unit === "days" ? "Estimate" : null;
  const sizeOf = (f: IssueFlow) => (typeof f.issue.estimate === "number" ? `${oneDecimal(f.issue.estimate)}d` : "–");
  const num = "whitespace-nowrap py-2 pl-3 text-right tabular-nums";
  const from: Record<string, From> = { Dev: reviewFrom(flows, "devDays"), Review: reviewFrom(flows, "reviewDays") };
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead className={`${labelClass} text-left`}>
          <tr className="border-b border-line">
            <th className="whitespace-nowrap py-2 pr-3">
              Ticket
              <SourceMark from="jira" />
            </th>
            {names && <th className="py-2 pr-3">Person</th>}
            <th className="py-2">Finished</th>
            {[...(size ? [size] : []), "Dev", "Review", "Cycle"].map((h) => (
              <th key={h} className="whitespace-nowrap py-2 pl-3 text-right">
                {h}
                {(h === "Dev" || h === "Review") && from[h] === "both" && <SourceMark from="github" />}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {flows.map((f) => (
            <tr key={f.issue.key} className="border-b border-line last:border-0">
              <td className="max-w-[20rem] py-2 pr-3">
                <IssueLink flow={f} />
                <span className="block truncate text-dim" title={f.issue.summary}>
                  {f.issue.summary}
                </span>
              </td>
              {names && (
                <td className="whitespace-nowrap py-2 pr-3">
                  {f.memberId === null ? (
                    f.issue.assigneeId ? (
                      (jiraNames?.get(f.issue.assigneeId) ?? "Someone else")
                    ) : (
                      "Unassigned"
                    )
                  ) : (
                    <Link className="hover:underline" href={`/people/${f.memberId}`}>
                      {names.get(f.memberId) ?? "Former member"}
                    </Link>
                  )}
                </td>
              )}
              <td className="whitespace-nowrap py-2">{formatDay(f.doneDay)}</td>
              {size && <td className={num}>{sizeOf(f)}</td>}
              <td className={num}>{formatDays(f.devDays)}</td>
              <td className={num}>{formatDays(f.reviewDays)}</td>
              <td className={num}>{formatDays(f.cycleDays)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RangeSwitch({ base, days }: { base: string; days: number }) {
  return (
    <nav aria-label="Range" className="flex gap-1 rounded-md bg-panel p-1">
      {[30, 60, 90].map((d) => (
        <Link
          key={d}
          href={`${base}?days=${d}`}
          aria-current={d === days ? "true" : undefined}
          className={`flex min-h-9 items-center rounded px-3 font-medium ${d === days ? "bg-brand text-on-brand" : "text-dim hover:text-ink"}`}
        >
          {d} days
        </Link>
      ))}
    </nav>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium underline underline-offset-2">
      {children}
    </Link>
  );
}

/**
 * Work left in a sprint: actual solid, ideal straight line dim, and the projected carry-over dashed.
 * `carry` is null when no projection should be shown.
 */
export function Burndown({
  total,
  ideal,
  actual,
  carry,
  unit,
}: {
  total: number;
  ideal: number[];
  actual: number[];
  carry: number | null;
  unit: Unit;
}) {
  const steps = Math.max(1, ideal.length - 1);
  const x = (i: number) => (i / steps) * 100;
  const y = (v: number) => 100 - (v / (total || 1)) * 100;
  const line = (values: number[]) => values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const left = actual.at(-1) ?? total;
  const text = `Sprint burndown: ${amount(total, unit)}, ${oneDecimal(left)} left${carry === null ? "" : `, projected carry-over ${Math.round(carry)}`}`;
  const last = actual.length - 1;
  return (
    <div>
      <Legend
        items={[
          ["inline-block h-0.5 w-4 bg-brand", "Actual"],
          ["inline-block h-0.5 w-4 bg-dim", "Ideal"],
          ...(carry === null ? [] : [["inline-block h-0.5 w-4 bg-review", "Projected"] as [string, string]]),
        ]}
      />
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={text}
        className="h-36 w-full overflow-visible"
      >
        <title>{text}</title>
        <polyline
          points={line(ideal)}
          fill="none"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          className="stroke-dim"
        />
        <polyline
          points={line(actual)}
          fill="none"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          className="stroke-brand"
        />
        {carry !== null && (
          <polyline
            points={`${x(last)},${y(actual[last] ?? total)} ${x(steps)},${y(carry)}`}
            fill="none"
            strokeWidth={2}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
            className="stroke-review"
          />
        )}
      </svg>
    </div>
  );
}

/** Work left against what usually gets finished. One bar, one mark. */
export function LoadBar({
  load,
  likely,
  high,
  over,
  scale,
  unit,
}: {
  load: number | null;
  likely: number;
  high: number;
  over: boolean;
  scale?: number;
  unit: Unit;
}) {
  const max = (scale ?? Math.max(load ?? 0, high, 1)) * 1.05;
  const work = load === null ? "Assigned unknown" : `${amount(load, unit)} of work`;
  const text = `${work}, about ${likely} usually finished, ${high} at best`;
  return (
    <div role="img" aria-label={text} title={text} className="relative h-6">
      <span className="absolute inset-x-0 top-1 h-4 rounded-sm bg-sunk" />
      {load !== null && (
        <span
          className={`absolute left-0 top-1 h-4 rounded-sm ${over ? "bg-accent" : "bg-brand"}`}
          style={{ width: `${(load / max) * 100}%` }}
        />
      )}
      {likely > 0 && (
        <span
          className="absolute top-0 h-6 w-1.5 -translate-x-1/2 rounded-sm border border-panel bg-dim"
          style={{ left: `${(likely / max) * 100}%` }}
        />
      )}
    </div>
  );
}
