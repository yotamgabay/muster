import Link from "next/link";
import type { ReactNode } from "react";
import type { Answer, Item, Note, State, View } from "@/lib/ask";
import type { Part, Response } from "@/lib/ask-panel";
import { formatDay } from "@/lib/dates";
import type { ReviewFigures } from "@/lib/types";
import { Bar } from "./charts";
import { type From, SourceMark } from "./source";
import { PRESENCE_META } from "./ui";

/** The most rows a list, column or timeline shows per part; the rest is counted. */
const ROWS = 100;

const STATE_LABEL: Record<State, string> = { finished: "finished", inProgress: "in progress", blocked: "blocked" };
const SEGMENT: Record<string, string> = {
  finished: "bg-brand",
  inProgress: "bg-dim",
  blocked: "bg-accent",
  unmarked: "bg-sunk",
  office: PRESENCE_META.office.bg,
  remote: PRESENCE_META.remote.bg,
  vacation: PRESENCE_META.vacation.bg,
  sick: PRESENCE_META.sick.bg,
  other: PRESENCE_META.other.bg,
};
/** A count's words for the chart: "in progress", not the internal "inProgress". Presence words pass through. */
const countLabel = (k: string): string => (k in STATE_LABEL ? STATE_LABEL[k as State] : k);
const SOURCE_FROM: Record<Part["source"], From | null> = { Jira: "jira", GitHub: "github", Muster: null };

type Names = Map<number, string>;
type Column = { id: number | null; name: string };

/** Every note as a plain sentence. Names people, never a bare code. */
export function noteSentence(note: Note, source: string, names: Names): string {
  const count = note.count ?? 0;
  switch (note.code) {
    case "noData":
      return `${source} has no data for this question yet.`;
    case "partialHistory":
      return "Muster has not kept the start of this period, so earlier work may be missing.";
    case "currentOnly":
      return "Muster only knows open work as it stands now, so past days show finished work only.";
    case "notLinked": {
      const who = (note.memberIds ?? []).map((id) => names.get(id) ?? "Former member").join(" and ");
      const account = source === "Jira" ? "Jira account" : "GitHub login";
      return `${who} has no ${account} linked, so their work is not shown.`;
    }
    case "unknownUpdate": {
      const noun = source === "GitHub" ? "pull request" : "ticket";
      return `${count} ${count === 1 ? `${noun} has` : `${noun}s have`} no known last update, so ${count === 1 ? "it is" : "they are"} left out of the quiet filter.`;
    }
    case "noDate":
      return `${count} ${count === 1 ? "item has" : "items have"} no date, so ${count === 1 ? "it is" : "they are"} not on the timeline.`;
    case "partialActivity":
      return `${count} pull ${count === 1 ? "request has" : "requests have"} no review data yet, so the review figures may be short.`;
    case "byMeetingDay":
      return "Tasks are dated by the day of their meeting.";
    case "activityOnly":
      return "Quiet means no activity on the pull request for the set number of working days.";
  }
}

function Ref({ href, children }: { href: string; children: ReactNode }) {
  if (href.startsWith("/")) {
    return (
      <Link href={href} className="font-medium underline underline-offset-2">
        {children}
      </Link>
    );
  }
  // Outside links open in a new tab. The sample links stay as they are.
  const external = /^https?:\/\//.test(href);
  return (
    <a
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noreferrer" : undefined}
      className="font-medium underline underline-offset-2"
    >
      {children}
    </a>
  );
}

/** "quiet 4 working days": whole days only, so a fraction never shows. */
const quietText = (days: number): string => `quiet ${Math.floor(days)} working days`;

/** One item as a line of text, with its link. */
function ItemLine({ item }: { item: Item }) {
  if (item.kind === "ticket") {
    return (
      <>
        <Ref href={item.url}>{item.key}</Ref> {item.title}
        <span className="text-dim">
          {" "}
          · {STATE_LABEL[item.state]}, {item.status}
          {item.quiet !== undefined ? `, ${quietText(item.quiet)}` : ""}
        </span>
      </>
    );
  }
  if (item.kind === "pull") {
    return (
      <>
        <Ref href={item.url}>{item.title}</Ref>
        <span className="text-dim">
          {" "}
          · {STATE_LABEL[item.state]}
          {item.quiet !== undefined ? `, ${quietText(item.quiet)}` : ""}
        </span>
      </>
    );
  }
  if (item.kind === "presence") return <>{PRESENCE_META[item.status].label}</>;
  if (item.kind === "task") {
    return (
      <>
        {item.text}
        <span className="text-dim">
          {" "}
          · {item.done ? "done" : "open"} · from <Link href={`/meetings/${item.meetingId}`}>{item.title}</Link>
        </span>
      </>
    );
  }
  return (
    <>
      <Link href={`/meetings/${item.meetingId}`} className="font-medium underline underline-offset-2">
        {item.title}
      </Link>
      {item.tasks.length > 0 && <span className="text-dim"> · {item.tasks.length} to do</span>}
    </>
  );
}

/** A key that tells an item apart from the others in its list. */
function itemKey(item: Item): string {
  switch (item.kind) {
    case "ticket":
      return `ticket-${item.key}`;
    case "pull":
      return `pull-${item.id}`;
    case "presence":
      return `presence-${item.memberId}-${item.day}-${item.status}`;
    case "task":
      return `task-${item.pointId}`;
    case "meeting":
      return `meeting-${item.meetingId}`;
  }
}

function noteKey(n: Note): string {
  return `${n.code}-${(n.memberIds ?? []).join(",")}-${n.count ?? ""}`;
}

const nameOf = (names: Names, id: number | null): string =>
  id === null ? "Nobody" : (names.get(id) ?? "Former member");

/** Items grouped by person in name order, "Nobody" last. Keeps the order the engine gave. */
function byPerson(items: Item[], names: Names): [string, Item[]][] {
  const out = new Map<string, Item[]>();
  for (const i of items) {
    const key = i.memberId === null ? "" : nameOf(names, i.memberId);
    const list = out.get(key);
    if (list) list.push(i);
    else out.set(key, [i]);
  }
  return [...out.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
}

function reviewLine(r: ReviewFigures): string {
  return `${r.reviewsGiven} reviews given, ${r.commentsGiven} comments given, ${r.commentsReceived} comments received, ${r.unanswered} unanswered`;
}

/** Tickets and pulls can hold open work, and only finished work is known for past days (see `currentOnly`). */
const hasOpenWork = (answer: Answer): boolean =>
  (answer.query.what === "tickets" || answer.query.what === "pulls") &&
  !answer.notes.some((n) => n.code === "currentOnly");

/** Only open work is listed: it is shown as it stands now, whatever the period. */
function openOnly(answer: Answer): boolean {
  if (!hasOpenWork(answer)) return false;
  const { states, quietDays } = answer.query;
  return states.length === 0 ? quietDays !== null : !states.includes("finished");
}

/** The date line: the period's range, or what open work shows instead of it. */
function datesLine(answer: Answer, range: string): string {
  if (openOnly(answer)) return "Open now, whatever the period";
  // A single state is "finished" here (open-only returned above), so only several states, or none, show both.
  if (hasOpenWork(answer) && answer.query.states.length !== 1) {
    return `Finished ${range}, and open work as it stands now`;
  }
  return range;
}

/** The part's heading: its source (with the mark), the date line, and every note. */
function Heading({ part, range, names }: { part: Part; range: string; names: Names }) {
  const from = SOURCE_FROM[part.source];
  return (
    <div>
      <h3 className="flex flex-wrap items-baseline gap-x-2 text-[15px] font-semibold">
        {`From ${part.source}`}
        {from !== null && <SourceMark from={from} />}
      </h3>
      <p className="text-sm text-dim">{datesLine(part.answer, range)}</p>
      {part.answer.notes.length > 0 && (
        <ul className="mt-2 grid gap-1 text-sm text-dim">
          {part.answer.notes.map((n) => (
            <li key={noteKey(n)}>{noteSentence(n, part.source, names)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Nothing in the part at all: its source line still shows, with this sentence under it. */
function isEmpty(answer: Answer): boolean {
  return answer.items.length === 0 && (answer.reviews === null || answer.reviews.rows.length === 0);
}

function ListBody({ answer, names }: { answer: Answer; names: Names }) {
  const shown = answer.items.slice(0, ROWS);
  const more = answer.items.length - shown.length;
  // Meetings belong to no one person, so they are one plain list.
  if (answer.query.what === "meetings") {
    return (
      <>
        <ul className="mt-3 grid gap-1 text-sm">
          {shown.map((i) => (
            <li key={itemKey(i)}>
              <ItemLine item={i} />
            </li>
          ))}
        </ul>
        {more > 0 && <p className="mt-2 text-sm text-dim">and {more} more</p>}
      </>
    );
  }
  return (
    <>
      {byPerson(shown, names).map(([name, items]) => (
        <section key={name || "nobody"} className="mt-3">
          <h4 className="text-sm font-medium">{name || "Nobody"}</h4>
          <ul className="mt-1 grid gap-1 text-sm">
            {items.map((i) => (
              <li key={itemKey(i)}>
                <ItemLine item={i} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {more > 0 && <p className="mt-2 text-sm text-dim">and {more} more</p>}
    </>
  );
}

function ReviewList({ rows, names }: { rows: ReviewFigures[]; names: Names }) {
  const sorted = [...rows].sort((a, b) => nameOf(names, a.memberId).localeCompare(nameOf(names, b.memberId)));
  return (
    <ul className="mt-3 grid gap-2 text-sm">
      {sorted.map((r) => (
        <li key={r.memberId} className="tabular-nums">
          <span className="font-medium">{nameOf(names, r.memberId)}</span>: {reviewLine(r)}
        </li>
      ))}
    </ul>
  );
}

function ChartBody({ answer, names }: { answer: Answer; names: Names }) {
  if (answer.query.what === "reviews") {
    const rows = [...(answer.reviews?.rows ?? [])].sort((a, b) =>
      nameOf(names, a.memberId).localeCompare(nameOf(names, b.memberId)),
    );
    const max = Math.max(0, ...rows.map((r) => r.reviewsGiven));
    return (
      <ul className="mt-3 grid gap-2">
        {rows.map((r) => {
          const name = nameOf(names, r.memberId);
          return (
            <li key={r.memberId} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] items-center gap-3 text-sm">
              <span className="truncate">{name}</span>
              <div>
                <Bar
                  max={max}
                  label={`${name}: ${r.reviewsGiven} reviews given`}
                  segments={[{ value: r.reviewsGiven, color: "bg-brand", title: `${r.reviewsGiven} reviews given` }]}
                />
                <p className="tabular-nums">{r.reviewsGiven} reviews given</p>
              </div>
            </li>
          );
        })}
      </ul>
    );
  }
  const groups = [...answer.groups].sort((a, b) => a.name.localeCompare(b.name));
  const sum = (c: Record<string, number>) => Object.values(c).reduce((s, v) => s + v, 0);
  // One shared scale for the whole part: the largest person total.
  const max = Math.max(0, ...groups.map((g) => (g.counts ? sum(g.counts) : 0)));
  return (
    <ul className="mt-3 grid gap-2">
      {groups.map((g) => {
        const name = g.name || "Nobody";
        return (
          <li
            key={`${g.memberId}-${g.name}`}
            className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] items-center gap-3 text-sm"
          >
            <span className="truncate">{name}</span>
            {g.counts === null ? (
              <p className="text-dim">no figures</p>
            ) : (
              <div>
                <Bar
                  max={max}
                  label={`${name}: ${Object.entries(g.counts)
                    .map(([k, v]) => `${v} ${countLabel(k)}`)
                    .join(", ")}`}
                  segments={Object.entries(g.counts).map(([k, v]) => ({
                    value: v,
                    color: SEGMENT[k] ?? "bg-dim",
                    title: `${v} ${countLabel(k)}`,
                  }))}
                />
                <p className="tabular-nums text-dim">
                  {Object.entries(g.counts)
                    .filter(([, v]) => v > 0)
                    .map(([k, v]) => `${v} ${countLabel(k)}`)
                    .join(" · ") || "none"}
                </p>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** One column per person, in name order: every person chosen keeps a column, even an empty one. */
function sideColumns(parts: Part[], names: Names): Column[] {
  const seen = new Map<number, Column>();
  for (const p of parts) {
    for (const g of p.answer.groups) {
      if (g.memberId !== null && !seen.has(g.memberId)) seen.set(g.memberId, { id: g.memberId, name: g.name });
    }
  }
  const cols = [...seen.values()].sort((a, b) => nameOf(names, a.id).localeCompare(nameOf(names, b.id)));
  if (parts.some((p) => p.answer.items.some((i) => i.memberId === null))) cols.push({ id: null, name: "Nobody" });
  return cols;
}

function SideBySide({ parts, names }: { parts: Part[]; names: Names }) {
  const columns = sideColumns(parts, names);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {columns.map((col) => (
        <section key={col.id ?? "nobody"} className="min-w-0">
          <h4 className="text-sm font-medium">{col.id === null ? "Nobody" : nameOf(names, col.id)}</h4>
          {parts.map((p) => {
            const all = p.answer.items.filter((i) => i.memberId === col.id);
            const mine = all.slice(0, ROWS);
            const more = all.length - mine.length;
            const review = p.answer.reviews?.rows.find((r) => r.memberId === col.id);
            return (
              <div key={p.source} className="mt-1">
                <p className="text-xs text-dim">{`From ${p.source}`}</p>
                {review && <p className="text-sm tabular-nums">{reviewLine(review)}</p>}
                {mine.length === 0 ? (
                  !review && <p className="text-sm text-dim">Nothing here.</p>
                ) : (
                  <ul className="grid gap-1 text-sm">
                    {mine.map((i) => (
                      <li key={itemKey(i)}>
                        <ItemLine item={i} />
                      </li>
                    ))}
                    {more > 0 && <li className="text-dim">and {more} more</li>}
                  </ul>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

/** Timeline: rows by day, each with the person's name and its source. Parts merge by day. */
function Timeline({ parts, names }: { parts: Part[]; names: Names }) {
  const all = parts
    .flatMap((p) => p.answer.items.map((item) => ({ item, source: p.source })))
    .sort((a, b) => (a.item.day ?? "").localeCompare(b.item.day ?? "") || a.source.localeCompare(b.source));
  const rows = all.slice(0, ROWS * parts.length);
  return (
    <>
      <ol className="mt-3 grid gap-1 text-sm">
        {rows.map(({ item, source }) => (
          <li key={`${source}-${itemKey(item)}`} className="flex flex-wrap gap-x-3">
            <span className="whitespace-nowrap tabular-nums text-dim">
              {item.day ? formatDay(item.day) : "No date"}
            </span>
            {item.kind !== "meeting" && <span className="font-medium">{nameOf(names, item.memberId)}</span>}
            <span className="min-w-0">
              <ItemLine item={item} />
            </span>
            <span className="text-xs text-dim">{source}</span>
          </li>
        ))}
      </ol>
      {all.length > rows.length && <p className="mt-2 text-sm text-dim">and {all.length - rows.length} more</p>}
    </>
  );
}

/**
 * The answer, from ready-made pieces. Every part says where it comes from: Jira, GitHub or Muster.
 * Presentational: nothing is fetched here.
 */
export function AskAnswer({
  response,
  members,
  view,
}: {
  response: Response;
  members: { id: number; name: string }[];
  view: View;
}) {
  const names: Names = new Map(members.map((m) => [m.id, m.name] as const));
  const { period, parts } = response;
  const range = `${formatDay(period.start)} to ${formatDay(period.end)}`;
  const combined = view === "sideBySide" || view === "timeline";
  const emptyText = (open: boolean) =>
    open ? "Nothing to show for this filter now." : "Nothing found for this period.";
  return (
    <div className="grid gap-5">
      {combined
        ? parts.map((p) => <Heading key={p.source} part={p} range={range} names={names} />)
        : parts.map((p) => (
            <section key={p.source} className="min-w-0">
              <Heading part={p} range={range} names={names} />
              {view === "chart" ? (
                <ChartBody answer={p.answer} names={names} />
              ) : p.answer.query.what === "reviews" ? (
                <ReviewList rows={p.answer.reviews?.rows ?? []} names={names} />
              ) : (
                <ListBody answer={p.answer} names={names} />
              )}
              {isEmpty(p.answer) && <p className="text-dim">{emptyText(openOnly(p.answer))}</p>}
            </section>
          ))}
      {view === "sideBySide" && <SideBySide parts={parts} names={names} />}
      {view === "timeline" && <Timeline parts={parts} names={names} />}
      {combined && parts.every((p) => isEmpty(p.answer)) && (
        <p className="text-dim">{emptyText(parts.every((p) => openOnly(p.answer)))}</p>
      )}
    </div>
  );
}
