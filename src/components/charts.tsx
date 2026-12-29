/** Hand-made HTML/SVG charts. Every value is also written out as text or in an accessible label. */
import Link from "next/link";
import type { ReactNode } from "react";
import { dayText } from "@/app/flow/shared";
import { formatDay, formatDays } from "@/lib/dates";
import type { Unit } from "@/lib/metrics";
import type { IssueFlow, SizeRow, WeekPoint } from "@/lib/types";
import { en } from "@/strings/en";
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
    <div role="img" aria-label={label} className={`flex overflow-hidden rounded-sm bg-track ${className}`}>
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
  weekOf,
  locale,
}: {
  points: WeekPoint[];
  value: (p: WeekPoint) => number | null;
  format: (n: number) => string;
  color: string;
  height: string;
  describe: (p: WeekPoint) => string;
  weekOf: (date: string) => string;
  locale: string;
}) {
  const max = Math.max(0, ...points.map((p) => value(p) ?? 0));
  const every = Math.ceil(points.length / 6);
  return (
    <ol dir="ltr" className="flex items-stretch gap-0.5 sm:gap-1">
      {points.map((p, i) => {
        const v = value(p);
        const text = `${weekOf(formatDay(p.weekStart, undefined, locale))}: ${describe(p)}`;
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
                  {formatDay(p.weekStart, undefined, locale)}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** Two separate charts: work done and median cycle time never share an axis. */
export function WeeklyTrend({
  points,
  unit,
  t = en.delivery.weekly,
  locale = "en-GB",
}: {
  points: WeekPoint[];
  unit: Unit;
  t?: typeof en.delivery.weekly;
  /** The locale for the week dates. Left out, English. */
  locale?: string;
}) {
  if (!points.some((p) => p.issues)) return <p className="text-dim">{t.none}</p>;
  return (
    <div className="grid gap-6">
      <div>
        <h3 className="mb-2 text-sm font-medium">{t.done[unit]}</h3>
        <Columns
          points={points}
          value={(p) => p.points}
          format={(n) => String(oneDecimal(n))}
          color="bg-brand"
          height="h-32"
          weekOf={t.weekOf}
          locale={locale}
          describe={(p) =>
            unit === "tickets" ? t.finished(t.amount(p.issues, unit)) : t.withPoints(t.amount(p.points, unit), p.issues)
          }
        />
      </div>
      <div>
        <div className="mb-2 flex items-center gap-2">
          <h3 className="text-sm font-medium">{t.cycle}</h3>
          <Info label={t.measure}>{t.partialWeeks}</Info>
        </div>
        <Columns
          points={points}
          value={(p) => p.medianCycle}
          format={(n) => n.toFixed(1)}
          color="bg-dim"
          height="h-20"
          weekOf={t.weekOf}
          locale={locale}
          describe={(p) =>
            p.issues === 0
              ? t.noWork
              : p.medianCycle === null
                ? t.noCycle(p.issues)
                : t.medianCycle(p.medianCycle.toFixed(1), p.issues)
          }
        />
      </div>
    </div>
  );
}

/** Cycle time by ticket size. Counting tickets has no sizes, so there are no rows for it. */
export function SizeChart({
  rows,
  unit,
  t = en.person.sizes,
  day = formatDays,
  amount = en.delivery.weekly.amount,
}: {
  rows: SizeRow[];
  unit: Unit;
  /** The page's words for the chart. Left out, English. */
  t?: typeof en.person.sizes;
  /** Days in the page's words. Left out, as formatDays. */
  day?: (n: number | null) => string;
  /** A size in the page's words, such as "2.5 estimated days". Left out, English. */
  amount?: (n: number, unit: Unit) => string;
}) {
  const max = Math.max(0, ...rows.map((r) => r.cycle.p85 ?? 0));
  return (
    <>
      {rows.some((r) => r.cycle.n > 0) && (
        <Legend
          items={[
            ["size-3 rounded-sm bg-brand", t.median],
            ["size-3 rounded-sm bg-dim", t.p85],
          ]}
        />
      )}
      <ul className="grid gap-3">
        {rows.map((r) => {
          const text = t.line(amount(r.points, unit), day(r.cycle.median), day(r.cycle.p85));
          return (
            <li key={r.points} className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-x-3">
              <span className="text-lg font-medium tabular-nums">
                {r.points}
                <span className="ms-1 text-sm font-normal text-dim">{t.day}</span>
              </span>
              {r.cycle.n === 0 ? (
                <p className="text-sm text-dim">{t.noData}</p>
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
                    {t.detail(day(r.cycle.median), day(r.cycle.p85))}{" "}
                    <span className="text-dim">{t.timed(r.cycle.n)}</span>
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
  t = en.delivery,
  src = en.source,
  locale = "en-GB",
}: {
  flows: (IssueFlow & { doneDay: string })[];
  names?: Map<number, string>;
  jiraNames?: Map<string, string>;
  unit: Unit;
  /** The page's words for the table, dayText's words included. Left out, English. */
  t?: typeof en.delivery;
  src?: { jira: string; github: string };
  locale?: string;
}) {
  const w = t.table;
  type Col = {
    head: string;
    key: "dev" | "review" | "cycle" | "estimate";
    value: (f: IssueFlow) => number | null;
    text: (n: number) => string;
  };
  const cols: Col[] = [
    ...(unit === "days"
      ? [
          {
            head: w.estimate,
            key: "estimate" as const,
            value: (f: IssueFlow) => (typeof f.issue.estimate === "number" ? f.issue.estimate : null),
            text: (n: number) => `${oneDecimal(n)}d`,
          },
        ]
      : []),
    { head: t.dev, key: "dev", value: (f) => f.devDays, text: (n) => dayText(n, t) },
    { head: t.review, key: "review", value: (f) => f.reviewDays, text: (n) => dayText(n, t) },
    { head: w.cycle, key: "cycle", value: (f) => f.cycleDays, text: (n) => dayText(n, t) },
  ];
  // A column stays only when at least one listed ticket has a value in it (0 counts as a value).
  const shown = cols.filter((c) => flows.some((f) => c.value(f) !== null));
  const num = "whitespace-nowrap py-2 ps-3 text-end tabular-nums";
  const from: Partial<Record<Col["key"], From>> = {
    dev: reviewFrom(flows, "devDays"),
    review: reviewFrom(flows, "reviewDays"),
  };
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead className={`${labelClass} text-start`}>
          <tr className="border-b border-line">
            <th className="whitespace-nowrap py-2 pe-3">
              {w.ticket}
              <SourceMark from="jira" labels={src} />
            </th>
            {names && <th className="py-2 pe-3">{w.person}</th>}
            <th className="py-2">{w.finished}</th>
            {shown.map((c) => (
              <th key={c.key} className="whitespace-nowrap py-2 ps-3 text-end">
                {c.head}
                {(c.key === "dev" || c.key === "review") && from[c.key] === "both" && (
                  <SourceMark from="github" labels={src} />
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {flows.map((f) => (
            <tr key={f.issue.key} className="border-b border-line last:border-0">
              <td className="max-w-[20rem] py-2 pe-3">
                <IssueLink flow={f} />
                <span className="block truncate text-dim" title={f.issue.summary}>
                  {f.issue.summary}
                </span>
              </td>
              {names && (
                <td className="whitespace-nowrap py-2 pe-3">
                  {f.memberId === null ? (
                    f.issue.assigneeId ? (
                      (jiraNames?.get(f.issue.assigneeId) ?? w.someone)
                    ) : (
                      w.unassigned
                    )
                  ) : (
                    <Link className="hover:underline" href={`/people/${f.memberId}`}>
                      {names.get(f.memberId) ?? w.former}
                    </Link>
                  )}
                </td>
              )}
              <td className="whitespace-nowrap py-2">{formatDay(f.doneDay, undefined, locale)}</td>
              {shown.map((c) => {
                const v = c.value(f);
                return (
                  <td key={c.key} className={num}>
                    {v === null ? "–" : c.text(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RangeSwitch({
  base,
  days,
  label = (d) => en.delivery.range(d),
  navLabel = en.delivery.rangeNav,
}: {
  base: string;
  days: number;
  /** The words for a range of N days. Left out, English. */
  label?: (d: number) => string;
  /** The name of the range group for screen readers, in the page's language. Left out, English. */
  navLabel?: string;
}) {
  return (
    <nav aria-label={navLabel} className="flex gap-1 rounded-md bg-panel p-1">
      {[30, 60, 90].map((d) => (
        <Link
          key={d}
          href={`${base}?days=${d}`}
          aria-current={d === days ? "true" : undefined}
          className={`flex min-h-9 items-center rounded px-3 font-medium ${d === days ? "bg-brand text-on-brand" : "text-dim hover:text-ink"}`}
        >
          {label(d)}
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
