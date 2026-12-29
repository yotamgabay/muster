import { type From, SourceMark } from "@/components/source";
import { Chip, figureClass, Info, Panel } from "@/components/ui";
import type { Unit } from "@/lib/metrics";
import { type Change, change, type TrendKey, type TrendPoint } from "@/lib/trends";
import { en } from "@/strings/en";
import { type Series, TrendChart } from "./trend-chart";

type Words = typeof en.trends;

/** The three measures in order, with the unit and wording each one shows. */
function measures(t: Words, unit: Unit) {
  return [
    {
      key: "pace" as const,
      title: t.pace[unit].title,
      unit: t.pace[unit].unit,
      note: t.pace.note,
      up: t.pace.up,
      down: t.pace.down,
    },
    { key: "task" as const, ...t.task },
    { key: "review" as const, ...t.review },
  ];
}

function inWords(c: Change, up: string, down: string, t: Words): string {
  if (c.before === null || c.direction === "unknown") return t.tooLittle;
  if (c.direction === "steady") return t.steady;
  return t.monthAgo(c.direction === "up" ? up : down, c.before.toFixed(1));
}

/**
 * Three small charts. With `team`, the person is drawn against the team as grey context. `counts` adds a sample size to a note.
 * Review comes from GitHub only in the windows where a linked pull request timed a ticket; otherwise from Jira statuses.
 * The words are English unless `t` and `src` give the page's own.
 */
export function Trends({
  points,
  name,
  team,
  counts,
  unit,
  t = en.trends,
  src = en.source,
  locale = "en-GB",
}: {
  unit: Unit;
  points: TrendPoint[];
  name: string;
  team?: TrendPoint[];
  counts?: Partial<Record<TrendKey, string>>;
  t?: Words;
  src?: { jira: string; github: string };
  /** The locale for the chart dates. Left out, English. */
  locale?: string;
}) {
  const github = [...points, ...(team ?? [])].some((p) => p.linked);
  const review: From = github ? "both" : "jira";
  return (
    <div className="grid gap-4 md:grid-cols-3 md:gap-y-0">
      {measures(t, unit).map((m) => {
        const c = change(points, m.key);
        const series: Series[] = [{ name, tone: "main", values: points.map((p) => p[m.key]) }];
        if (team) series.unshift({ name: t.team, tone: "context", values: team.map((p) => p[m.key]) });
        const base = m.key === "review" && review === "jira" ? t.review.statusNote : m.note;
        const from: From = m.key === "review" ? review : "jira";
        const sentence = c ? inWords(c, m.up, m.down, t) : "";
        const tone =
          c?.direction === "steady"
            ? "text-dim"
            : m.key === "pace"
              ? "text-ink"
              : c?.direction === "up"
                ? "text-accent"
                : "text-brand";
        return (
          <Panel
            key={m.key}
            className="md:row-span-3 md:grid md:grid-rows-subgrid md:gap-y-0"
            title={
              <>
                {m.title}
                <SourceMark from={from} labels={src} />
              </>
            }
            actions={<Info label={t.measure}>{base}</Info>}
            note={counts?.[m.key]}
          >
            <div>
              {c ? (
                <>
                  <p className={`text-3xl ${figureClass}`}>
                    {c.now.toFixed(1)}
                    <span className="ms-2 text-base font-normal text-dim">{m.unit}</span>
                  </p>
                  {c.before === null || c.direction === "unknown" ? (
                    <p className="mb-4">
                      <Chip title={sentence}>{t.noComparison}</Chip>
                    </p>
                  ) : (
                    <p className={`mb-4 text-lg font-medium tabular-nums ${tone}`} title={sentence}>
                      <span aria-hidden>
                        {c.direction === "up" ? "▲" : c.direction === "down" ? "▼" : "＝"} {t.from(c.before.toFixed(1))}
                      </span>
                      <span className="sr-only">{sentence}</span>
                    </p>
                  )}
                </>
              ) : (
                <p className={`text-3xl ${figureClass} text-dim`} title={t.notEnough}>
                  –<span className="sr-only">{t.notEnough}</span>
                </p>
              )}
            </div>
            <div>
              {c && (
                <TrendChart
                  days={points.map((p) => p.day)}
                  series={series}
                  unit={m.unit}
                  label={m.title}
                  locale={locale}
                  words={t}
                />
              )}
              {c && team && (
                <ul className="mt-2 flex gap-4 text-sm text-dim">
                  {[...series].reverse().map((s) => (
                    <li key={s.name} className="flex items-center gap-2">
                      <span aria-hidden className={`h-0.5 w-4 ${s.tone === "main" ? "bg-brand" : "bg-dim"}`} />
                      {s.name}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
