"use client";
import { type KeyboardEvent, type PointerEvent, useState } from "react";
import { formatDay } from "@/lib/dates";
import type { en } from "@/strings/en";
import { useStrings } from "./strings";

/** The words the chart speaks. */
type TrendWords = Pick<typeof en.trends, "weeksTo" | "readWeeksTo" | "byDay" | "byWeek" | "noReading">;

export interface Series {
  name: string;
  values: (number | null)[];
  /** The subject of the chart is drawn strong; what it is compared with stays grey. */
  tone: "main" | "context";
}

const STROKE = { main: "stroke-brand", context: "stroke-dim" };
const FILL = { main: "bg-brand", context: "bg-dim" };

/** A round number at or above the largest value, so the top gridline is easy to read. */
function niceMax(values: number[]): number {
  const max = Math.max(...values, 0);
  const step = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 40, 50, 75, 100].find((x) => x >= max);
  return step ?? Math.ceil(max / 100) * 100;
}

/** SVG path on a 100 by 100 field. A missing reading breaks the line instead of bridging it. */
function path(values: (number | null)[], max: number): string {
  let pen = "M";
  return values
    .map((v, i) => {
      if (v === null) {
        pen = "M";
        return "";
      }
      const command = `${pen}${(i / Math.max(1, values.length - 1)) * 100} ${100 - (v / max) * 100}`;
      pen = "L";
      return command;
    })
    .join("");
}

export function TrendChart({
  days,
  series,
  unit,
  label,
  daily = false,
  locale = "en-GB",
}: {
  days: string[];
  series: Series[];
  unit: string;
  label: string;
  /** Each value belongs to its own day. Otherwise it is the four weeks up to that day, read week by week. */
  daily?: boolean;
  /** The locale for the dates. Left out, English. */
  locale?: string;
}) {
  // Read here, not passed in: some of the words are functions, which a server component cannot hand over.
  const words = useStrings().trends;
  const [at, setAt] = useState<number | null>(null);
  const last = days.length - 1;
  const max = niceMax(series.flatMap((s) => s.values.filter((v) => v !== null)));
  const x = (i: number) => (i / Math.max(1, last)) * 100;
  const shown = at ?? last;

  const follow = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.min(last, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * last))));
  };
  const step = (e: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    setAt(Math.min(last, Math.max(0, shown + move)));
  };

  return (
    <figure>
      {/* Time runs left to right on every language, so the plot stays LTR. */}
      <div
        dir="ltr"
        role="slider"
        tabIndex={0}
        aria-label={`${label}, ${daily ? words.byDay : words.byWeek}`}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={shown}
        aria-valuetext={readout(days[shown] ?? "", series, shown, unit, daily, locale, words)}
        onPointerMove={follow}
        onPointerDown={follow}
        onPointerLeave={() => setAt(null)}
        onKeyDown={step}
        onBlur={() => setAt(null)}
        className="relative mt-6 h-24 touch-pan-y"
      >
        <span aria-hidden className="absolute inset-x-0 top-0 border-t border-line">
          <span className="absolute bottom-0.5 left-0 text-xs text-dim">{max}</span>
        </span>
        <span aria-hidden className="absolute inset-x-0 bottom-0 border-b border-line" />
        <svg
          aria-hidden
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
        >
          {series.map((s) => (
            <path
              key={s.name}
              d={path(s.values, max)}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              strokeLinecap="round"
              className={`fill-none stroke-2 ${STROKE[s.tone]}`}
            />
          ))}
        </svg>
        {at !== null && <span aria-hidden className="absolute inset-y-0 w-px bg-dim" style={{ left: `${x(at)}%` }} />}
        {series.map((s) => {
          const v = s.values[shown];
          return typeof v === "number" ? (
            <span
              key={s.name}
              aria-hidden
              className={`absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-panel ${FILL[s.tone]}`}
              style={{ left: `${x(shown)}%`, bottom: `${(v / max) * 100}%` }}
            />
          ) : null;
        })}
        {at !== null && (
          <div
            aria-hidden
            className={`pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-md border border-line bg-panel px-2 py-1 text-sm ${x(at) > 50 ? "-translate-x-full" : ""}`}
            style={{ left: `calc(${x(at)}% ${x(at) > 50 ? "-" : "+"} 10px)` }}
          >
            <span className="block text-dim">
              {daily ? "" : `${words.weeksTo} `}
              {formatDay(days[at] ?? "", undefined, locale)}
            </span>
            {series.map((s) => (
              <span key={s.name} className="flex items-center gap-2">
                <span className={`h-0.5 w-3 ${FILL[s.tone]}`} />
                <strong className="font-medium tabular-nums">{s.values[at]?.toFixed(1) ?? "–"}</strong>
                <span className="text-dim">{s.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      <figcaption aria-hidden className="mt-1 flex justify-between text-xs text-dim">
        <span>{formatDay(days[0] ?? "", undefined, locale)}</span>
        <span>{formatDay(days[last] ?? "", undefined, locale)}</span>
      </figcaption>
    </figure>
  );
}

function readout(
  day: string,
  series: Series[],
  i: number,
  unit: string,
  daily: boolean,
  locale: string,
  words: TrendWords,
): string {
  const values = series.map((s) => `${s.name} ${s.values[i]?.toFixed(1) ?? words.noReading}`);
  return `${daily ? "" : `${words.readWeeksTo} `}${formatDay(day, undefined, locale)}: ${values.join(", ")} ${unit}`;
}
