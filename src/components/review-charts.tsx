/** Hand-made charts for the Reviews page. Every value is also written out as text or in an accessible label. */
import Link from "next/link";
import { formatHours } from "@/components/reviews";
import { Initials, labelClass } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import type { ReviewGrid } from "@/lib/reviews";
import type { Dist } from "@/lib/types";

/** Hours as a short figure for a column's top: "3h" under a day, "1.5d" from a day up. */
const short = (h: number) => (h < 24 ? `${Math.round(h)}h` : `${(h / 24).toFixed(1)}d`);

/** One column per week of medians, on one axis. Weeks with nothing counted show no column. */
export function WeekColumns({
  weeks,
  what,
  color,
  format = short,
  noun,
}: {
  weeks: { weekStart: string; d: Dist }[];
  /** Names the measure in the text for screen readers, such as "to first review". */
  what: string;
  color: string;
  /** Prints a column's top figure from its median hours. */
  format?: (h: number) => string;
  /** What is counted, for the screen-reader text: "pull request" or "ticket". */
  noun: "pull request" | "ticket";
}) {
  if (!weeks.some((w) => w.d.n > 0)) return null;
  const max = Math.max(0, ...weeks.map((w) => w.d.median ?? 0));
  const every = Math.ceil(weeks.length / 6);
  return (
    <ol dir="ltr" className="flex items-stretch gap-0.5 sm:gap-1">
      {weeks.map((w, i) => {
        const d = w.d;
        const text = `Week of ${formatDay(w.weekStart)}: ${
          d.median === null
            ? `no ${noun}s`
            : `${formatHours(d.median)} median ${what}, ${d.n} ${noun}${d.n === 1 ? "" : "s"}`
        }`;
        // Centred when every column is labelled; otherwise right-aligned, except the first, which stays inside the left edge.
        const dateAlign = every === 1 ? "left-1/2 -translate-x-1/2" : i === 0 ? "left-0" : "right-0";
        return (
          <li key={w.weekStart} title={text} className="flex min-w-0 flex-1 flex-col">
            <span className="sr-only">{text}</span>
            <span aria-hidden className="flex h-32 flex-col justify-end">
              <span className="text-center text-xs tabular-nums text-dim">
                {d.median === null || (weeks.length > 8 && (weeks.length - 1 - i) % every !== 0)
                  ? ""
                  : format(d.median)}
              </span>
              <span
                className={`block rounded-t-sm ${color}`}
                style={{ height: `${max && d.median ? (d.median / max) * 80 : 0}%` }}
              />
            </span>
            <span aria-hidden className="relative h-5 border-t border-line">
              {(weeks.length - 1 - i) % every === 0 && (
                <span className={`absolute top-0.5 whitespace-nowrap text-xs text-dim ${dateAlign}`}>
                  {formatDay(w.weekStart)}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Share of the author's pull requests, as a shade: the darker, the more of their work this reviewer did. */
function shade(n: number, total: number): string {
  if (n === 0 || total === 0) return "";
  const share = n / total;
  if (share >= 0.5) return "bg-brand/50";
  if (share >= 0.3) return "bg-brand/30";
  if (share >= 0.15) return "bg-brand/15";
  return "";
}

/**
 * Who reviews whose work: rows are the authors, columns the reviewers, each cell the pull requests reviewed.
 * Shade shows the share of the row. "Outside the team" appears only when someone outside reviewed.
 */
export function ReviewGridTable({ grid }: { grid: ReviewGrid }) {
  const outside = grid.others.some((n) => n > 0);
  const head = "px-2 py-2 text-center align-bottom font-medium";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] text-sm">
        <thead className="text-dim">
          <tr className="border-b border-line">
            <th scope="col" className={`whitespace-nowrap py-2 pe-3 text-start align-bottom ${labelClass}`}>
              Author
            </th>
            {grid.reviewers.map((r) => (
              <th key={r.memberId} scope="col" className={head}>
                <span className="flex flex-col items-center gap-1">
                  <Initials name={r.name} />
                  {r.name}
                </span>
              </th>
            ))}
            {outside && (
              <th scope="col" className={`${head} ${labelClass}`}>
                Outside the team
              </th>
            )}
            <th scope="col" className={`py-2 ps-3 text-end align-bottom ${labelClass}`}>
              PRs
            </th>
          </tr>
        </thead>
        <tbody>
          {grid.authors.map((a, i) => {
            const total = grid.totals[i] ?? 0;
            const row = grid.cells[i] ?? [];
            const alone = grid.alone[i] ?? null;
            const soleName = grid.reviewers.find((x) => x.memberId === alone)?.name;
            const aloneText = alone === null ? "" : `Only ${soleName} reviews ${a.name}’s work.`;
            return (
              <tr key={a.memberId} className="border-b border-line last:border-0">
                <th scope="row" className="whitespace-nowrap py-2 pe-3 text-start font-medium">
                  <span className="flex items-center gap-2">
                    <Initials name={a.name} />
                    <Link href={`/people/${a.memberId}`} className="hover:underline">
                      {a.name}
                    </Link>
                  </span>
                </th>
                {grid.reviewers.map((r, j) => {
                  const n = row[j] ?? 0;
                  const sole = alone !== null && r.memberId === alone;
                  return (
                    <td
                      key={r.memberId}
                      title={sole ? aloneText : undefined}
                      className={`px-2 py-2 text-center tabular-nums ${shade(n, total)} ${sole ? "ring-2 ring-inset ring-accent" : ""}`}
                    >
                      {sole && <span className="sr-only">{aloneText}</span>}
                      {n === 0 ? <span className="text-dim">–</span> : n}
                    </td>
                  );
                })}
                {outside && <td className="px-2 py-2 text-center tabular-nums">{grid.others[i] || "–"}</td>}
                <td className="py-2 ps-3 text-end font-medium tabular-nums">{total}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
