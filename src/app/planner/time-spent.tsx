/** Where the time of one sprint's tickets went, longest first. Built from status changes, so it needs no estimate. */
import { Bar, Legend } from "@/components/charts";
import { SourceMark } from "@/components/source";
import { Panel } from "@/components/ui";
import { plural } from "@/lib/brief";
import { statusDays, type Unit } from "@/lib/metrics";
import type { Snapshot } from "@/lib/types";

const SHOWN = 15;
const oneDecimal = (n: number) => Math.round(n * 10) / 10;

export function TimeSpent({ s, sprintId, name, unit }: { s: Snapshot; sprintId: number; name: string; unit: Unit }) {
  const tickets = s.issues.filter((i) => i.sprintId === sprintId);
  if (!tickets.length) return null;
  const spent = statusDays(s, tickets);
  const times = tickets
    .map((issue) => {
      const t = spent.get(issue.key) ?? { progress: 0, review: 0 };
      return { issue, progress: oneDecimal(t.progress), review: oneDecimal(t.review), total: t.progress + t.review };
    })
    .sort((a, b) => b.total - a.total || a.issue.key.localeCompare(b.issue.key, "en", { numeric: true }));
  const max = Math.max(0, ...times.map((t) => t.total));
  const list = (part: typeof times) => (
    <ul className="divide-y divide-line">
      {part.map(({ issue, progress, review }) => {
        const inProgress = `${plural(progress, "day")} in progress`;
        const inReview = `${plural(review, "day")} in review`;
        const text =
          progress || review
            ? `${progress}d + ${review}d`
            : issue.statusCategory === "todo"
              ? "Not started"
              : issue.status;
        return (
          <li
            key={issue.key}
            className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_11rem] sm:items-center"
          >
            <p className="truncate" title={issue.summary}>
              <a href={issue.url} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                {issue.key}
              </a>{" "}
              <bdi className="text-dim">{issue.summary}</bdi>
            </p>
            <Bar
              max={max}
              label={`${issue.key}: ${inProgress}, ${inReview}`}
              segments={[
                { value: progress, color: "bg-brand", title: inProgress },
                { value: review, color: "bg-review", title: inReview },
              ]}
            />
            <p className="text-sm tabular-nums sm:text-right">
              {text}
              {unit === "days" && typeof issue.estimate === "number" && (
                <span className="text-dim">, estimate {oneDecimal(issue.estimate)}d</span>
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
  return (
    <Panel
      title={
        <>
          Where the time went: <bdi className="normal-case tracking-normal">{name}</bdi>
          <SourceMark from="jira" />
        </>
      }
    >
      <Legend
        items={[
          ["size-3 rounded-sm bg-brand", "In progress"],
          ["size-3 rounded-sm bg-review", "Review"],
        ]}
      />
      {list(times.slice(0, SHOWN))}
      {times.length > SHOWN && (
        <details className="border-t border-line pt-2">
          <summary className="text-sm font-medium">{times.length - SHOWN} more</summary>
          {list(times.slice(SHOWN))}
        </details>
      )}
    </Panel>
  );
}
