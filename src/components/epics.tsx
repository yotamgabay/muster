import type { EpicProgress } from "@/lib/epics";
import type { EpicTicket } from "@/lib/types";
import { Bar, Legend } from "./charts";
import { SourceMark } from "./source";
import { Chevron, Chip, Empty, Fold, labelClass, Panel } from "./ui";

const LEGEND: [string, string][] = [
  ["size-3 rounded-sm bg-brand", "Finished"],
  ["size-3 rounded-sm bg-brand/40", "In progress"],
  ["size-3 rounded-sm border border-line bg-sunk", "To do"],
];

/** The epics panel on Delivery times: each epic's planned and finished tickets, open epics first. */
export function EpicsPanel({ rows }: { rows: EpicProgress[] }) {
  const open = rows.filter((r) => r.epic.statusCategory !== "done");
  const done = rows.filter((r) => r.epic.statusCategory === "done");
  return (
    <>
      <Panel
        title={
          <>
            Epics
            <SourceMark from="jira" />
          </>
        }
      >
        <Legend items={LEGEND} />
        {open.length ? (
          <div className="divide-y divide-line">
            {open.map((p) => (
              <EpicRow key={p.epic.key} p={p} />
            ))}
          </div>
        ) : (
          <Empty title="No open epics" />
        )}
      </Panel>
      {done.length > 0 && (
        <Fold title="Done epics" note={done.length}>
          <div className="divide-y divide-line">
            {done.map((p) => (
              <EpicRow key={p.epic.key} p={p} />
            ))}
          </div>
        </Fold>
      )}
    </>
  );
}

function EpicRow({ p }: { p: EpicProgress }) {
  const { epic, done, doing, todo, total, recent, planned, finished } = p;
  const pending = doing + todo;
  return (
    <details className="group/epic min-w-0 py-3">
      <summary className="grid cursor-pointer list-none gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)] md:items-center [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Chevron className="group-open/epic:rotate-90" />
          <a
            href={epic.url}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-sm tabular-nums text-dim hover:underline"
          >
            {epic.key}
          </a>
          <span className="min-w-0 font-medium">
            <bdi>{epic.summary}</bdi>
          </span>
          {recent > 0 && <Chip>+{recent} in 7 days</Chip>}
        </div>
        <div className="grid min-w-0 gap-1 tabular-nums">
          <Bar
            className="h-3"
            max={total}
            label={`${done} finished, ${pending} planned of ${total}`}
            segments={[
              { value: done, color: "bg-brand", title: `Done: ${done}` },
              { value: doing, color: "bg-brand/40", title: `In progress: ${doing}` },
              { value: todo, color: "border border-line bg-sunk", title: `To do: ${todo}` },
            ]}
          />
          <p aria-hidden className="flex flex-wrap items-center gap-x-5 gap-y-1 text-lg font-medium">
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-brand" />
              {done}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm bg-brand/40" />
              {doing}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm border border-line bg-sunk" />
              {todo}
            </span>
          </p>
        </div>
      </summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <TicketList title="Planned" tickets={planned} />
        <TicketList title="Finished" tickets={finished} />
      </div>
    </details>
  );
}

function TicketList({ title, tickets }: { title: string; tickets: EpicTicket[] }) {
  return (
    <div className="min-w-0">
      <h3 className={labelClass}>
        {title} {tickets.length}
      </h3>
      {tickets.length ? (
        <ul className="mt-2 max-h-80 divide-y divide-line overflow-y-auto">
          {tickets.map((t) => (
            <li key={t.key} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 py-2 text-sm">
              <a href={t.url} target="_blank" rel="noreferrer" className="tabular-nums hover:underline">
                {t.key}
              </a>
              <bdi className="min-w-0 break-words">{t.summary}</bdi>
              <span className="col-start-2 text-dim">{t.status}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-dim">–</p>
      )}
    </div>
  );
}
