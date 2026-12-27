import { type From, SourceMark } from "@/components/source";
import { Chip, figureClass, Info, Panel } from "@/components/ui";
import type { Unit } from "@/lib/metrics";
import { type Change, change, type TrendKey, type TrendPoint } from "@/lib/trends";
import { type Series, TrendChart } from "./trend-chart";

const MEASURES: { key: TrendKey; title: string; unit: string; note: string; up: string; down: string }[] = [
  {
    key: "pace",
    title: "Tickets per week",
    unit: "tickets",
    note: "Per person, days off left out",
    up: "Up from",
    down: "Down from",
  },
  {
    key: "task",
    title: "Time per ticket",
    unit: "days",
    note: "From start to done",
    up: "Slower than",
    down: "Faster than",
  },
  {
    key: "review",
    title: "Time in review",
    unit: "days",
    note: "Pull request to merge, or review status",
    up: "Slower than",
    down: "Faster than",
  },
];

const PACE: Record<Unit, { title: string; unit: string }> = {
  days: { title: "Estimated days per week", unit: "estimated days" },
  tickets: { title: "Tickets per week", unit: "tickets" },
};

function inWords(c: Change, up: string, down: string): string {
  if (c.before === null || c.direction === "unknown") return "Too little history to compare";
  if (c.direction === "steady") return "About the same as a month ago";
  return `${c.direction === "up" ? up : down} ${c.before.toFixed(1)} a month ago`;
}

/**
 * Three small charts. With `team`, the person is drawn against the team as grey context. `counts` adds a sample size to a note.
 * Review comes from GitHub only in the windows where a linked pull request timed a ticket; otherwise from Jira statuses.
 */
export function Trends({
  points,
  name,
  team,
  counts,
  unit,
}: {
  unit: Unit;
  points: TrendPoint[];
  name: string;
  team?: TrendPoint[];
  counts?: Partial<Record<TrendKey, string>>;
}) {
  const github = [...points, ...(team ?? [])].some((p) => p.linked);
  const review: From = github ? "both" : "jira";
  return (
    <div className="grid gap-4 md:grid-cols-3 md:gap-y-0">
      {MEASURES.map((x) => (x.key === "pace" ? { ...x, ...PACE[unit] } : x)).map((m) => {
        const c = change(points, m.key);
        const series: Series[] = [{ name, tone: "main", values: points.map((p) => p[m.key]) }];
        if (team) series.unshift({ name: "Team", tone: "context", values: team.map((p) => p[m.key]) });
        const base = m.key === "review" && review === "jira" ? "Time in review status" : m.note;
        const from: From = m.key === "review" ? review : "jira";
        const sentence = c ? inWords(c, m.up, m.down) : "";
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
                <SourceMark from={from} />
              </>
            }
            actions={<Info>{base}</Info>}
            note={counts?.[m.key]}
          >
            <div>
              {c ? (
                <>
                  <p className={`text-3xl ${figureClass}`}>
                    {c.now.toFixed(1)}
                    <span className="ml-2 text-base font-normal text-dim">{m.unit}</span>
                  </p>
                  {c.before === null || c.direction === "unknown" ? (
                    <p className="mb-4">
                      <Chip title={sentence}>No comparison</Chip>
                    </p>
                  ) : (
                    <p className={`mb-4 text-lg font-medium tabular-nums ${tone}`} title={sentence}>
                      <span aria-hidden>
                        {c.direction === "up" ? "▲" : c.direction === "down" ? "▼" : "＝"} from {c.before.toFixed(1)}
                      </span>
                      <span className="sr-only">{sentence}</span>
                    </p>
                  )}
                </>
              ) : (
                <p
                  className={`text-3xl ${figureClass} text-dim`}
                  title="Not enough finished work in the last four weeks."
                >
                  –<span className="sr-only">Not enough finished work in the last four weeks.</span>
                </p>
              )}
            </div>
            <div>
              {c && <TrendChart days={points.map((p) => p.day)} series={series} unit={m.unit} label={m.title} />}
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
