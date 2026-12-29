import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";
import { CopyButton } from "@/app/standup/copy";
import type { Answer, Item, MeetingItem, Note, PresenceItem, State, TaskItem, View } from "@/lib/ask";
import type { Part, Response, Sort } from "@/lib/ask-panel";
import { type Row, workRows } from "@/lib/ask-rows";
import { formatDay, toDay } from "@/lib/dates";
import type { ReviewFigures } from "@/lib/types";
import { en } from "@/strings/en";
import { Bar } from "./charts";
import { Initials } from "./shell-context";
import { type From, SourceMark } from "./source";
import { PRESENCE_META } from "./ui";

/** Rows shown before the "N more" button. */
const LIMIT = 10;
/** The most rows shown once expanded; the rest is counted. */
const CAP = 100;

/** The words and the date locale of the answer. English when none are given. */
interface W {
  t: typeof en.ask;
  locale: string;
}
const day = (d: string, w: W): string => formatDay(d, undefined, w.locale);
/** The status dot beside a row: the same colours as the chart's work segments. */
const DOT: Record<State, string> = { finished: "bg-office", inProgress: "bg-remote", blocked: "bg-accent" };
const SEGMENT: Record<string, string> = {
  finished: DOT.finished,
  inProgress: DOT.inProgress,
  blocked: DOT.blocked,
  unmarked: "bg-sunk",
  office: PRESENCE_META.office.bg,
  remote: PRESENCE_META.remote.bg,
  vacation: PRESENCE_META.vacation.bg,
  sick: PRESENCE_META.sick.bg,
  other: PRESENCE_META.other.bg,
};
/** A count's words for the chart: "in progress", not the internal "inProgress". Presence words pass through. */
const countLabel = (k: string, w: W): string => (k in w.t.state ? w.t.state[k as State] : w.t.word(k));

type Names = Map<number, string>;
type Column = { id: number | null; name: string };

/** Every note as a plain sentence. Names people, never a bare code. */
export function noteSentence(note: Note, source: string, names: Names, t: W["t"] = en.ask): string {
  const count = note.count ?? 0;
  switch (note.code) {
    case "noData":
      return t.noData([source]);
    case "notConnected":
      return t.noGithub;
    case "partialHistory":
      return t.partialHistory;
    case "currentOnly":
      return t.currentOnly;
    case "notLinked": {
      const who = (note.memberIds ?? []).map((id) => names.get(id) ?? t.formerMember);
      return t.notShown(who, source === "Jira" ? t.jiraAccount : t.githubLogin);
    }
    case "unknownUpdate":
      return t.unknownUpdate(count, source === "GitHub");
    case "noDate":
      return t.undated(count);
    case "partialActivity":
      return t.partialActivity(count);
    case "byMeetingDay":
      return t.byMeetingDay;
    case "activityOnly":
      return t.activityOnly;
  }
}

/**
 * Every note of the answer as a sentence, each once. They sit under "About this answer". The history note is left out
 * when the "Since" line says the same.
 */
export function notesOf(response: Response, members: { id: number; name: string }[], t: W["t"] = en.ask): string[] {
  const names: Names = new Map(members.map((m) => [m.id, m.name] as const));
  const out = new Set<string>();
  for (const part of response.parts) {
    for (const note of part.answer.notes) {
      if (note.code === "partialHistory" && response.since) continue;
      out.add(noteSentence(note, part.source, names, t));
    }
  }
  return [...out];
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

const nameOf = (names: Names, id: number | null, w: W): string =>
  id === null ? w.t.nobody : (names.get(id) ?? w.t.formerMember);

/** The key that tells an item apart from the others in its list. */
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

/** The row's place in its list, for the fade-in delay (see `.ask-row` in globals.css). */
const rowStyle = (place: number): CSSProperties => ({ "--i": Math.min(place, 12) }) as CSSProperties;

/** The first `limit` rows, and the open one even when it is past them, so a row a follow-up opened always shows. */
function firstRows<T>(list: T[], limit: number, keyOf: (t: T) => string, openId?: string): T[] {
  const extra = openId === undefined ? [] : list.slice(limit).filter((t) => keyOf(t) === openId);
  return [...list.slice(0, limit), ...extra];
}

/** The facts under an opened row: the status, who, when, and for a ticket its last update and pull request. */
function Facts({ item, names, w }: { item: Item; names: Names; w: W }) {
  const { t } = w;
  const doneWord = (done: boolean) => (done ? t.done : t.open);
  if (item.kind === "meeting") {
    return (
      <div className="grid gap-1">
        {item.tasks.length > 0 && (
          <ul className="grid gap-1">
            {item.tasks.map((task) => (
              <li key={task.pointId}>{`${task.text} · ${doneWord(task.done)}${task.who ? ` · ${task.who}` : ""}`}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  if (item.kind === "task") {
    return <p>{`${t.status(doneWord(item.done))}${item.who ? ` · ${t.owner(item.who)}` : ""}`}</p>;
  }
  if (item.kind === "presence") return null;
  const person = item.memberId === null ? null : nameOf(names, item.memberId, w);
  const verb =
    item.state === "finished"
      ? item.kind === "pull"
        ? t.merged
        : t.finishedOn
      : item.kind === "pull"
        ? t.opened
        : item.state === "blocked"
          ? t.blockedSince
          : t.started;
  const updated =
    item.kind === "ticket" && item.updated && Number.isFinite(Date.parse(item.updated))
      ? day(toDay(new Date(item.updated)), w)
      : null;
  return (
    <div className="grid gap-1">
      <p>{item.kind === "ticket" ? `${item.key} · ${item.status}` : t.state[item.state]}</p>
      {person && <p>{person}</p>}
      {item.day && <p>{verb(day(item.day, w))}</p>}
      {/* Whole days only, so a fraction never shows. */}
      {item.quiet !== undefined && <p>{t.quietFor(Math.floor(item.quiet))}</p>}
      {updated && <p>{t.lastUpdated(updated)}</p>}
      {item.kind === "ticket" && item.effort && <p>{item.effort}</p>}
      {item.kind === "ticket" && item.pull && (
        <p>
          {t.pull} <Ref href={item.pull.url}>{item.pull.title}</Ref>
        </p>
      )}
    </div>
  );
}

/** The actions under an opened row. The copy link is only for a real https address, never a sample one. */
function Actions({ item, w: { t } }: { item: Item; w: W }) {
  if (item.kind === "task" || item.kind === "meeting") {
    return (
      <Link href={`/meetings/${item.meetingId}`} className="font-medium underline underline-offset-2">
        {t.openMeeting}
      </Link>
    );
  }
  if (item.kind === "ticket" || item.kind === "pull") {
    return (
      <>
        <Ref href={item.url}>{item.kind === "ticket" ? t.openJira : t.openGithub}</Ref>
        {/^https:\/\//.test(item.url) && (
          <CopyButton text={item.url} label={t.copyLink} done={t.copied} failed={t.noCopy} />
        )}
      </>
    );
  }
  return null;
}

/** One row of the list. Every row shows the same way: a dot, the person, the title, the source, and a figure at the right. */
interface Entry {
  key: string;
  memberId: number | null;
  name: string;
  /** The status: its dot colour. Presence rows have none. */
  state?: State;
  /** The dot's word, where it differs from the state's ("open" for a task). */
  dotWord?: string;
  title: string;
  from: From | null;
  day: string | null;
  /** The figure at the right: working days for work, a date for the rest. */
  right: { text: string; title: string } | null;
  /** What an opened row shows. Undefined: a plain row that does not open. */
  body?: ReactNode;
}

const dateRight = (d: string | null, w: W): Entry["right"] => (d ? { text: day(d, w), title: day(d, w) } : null);

/** Working days in the state, whole: "3d", "<1d", and nothing when the start is unknown. */
function daysRight(days: number | null, state: State, { t }: W): Entry["right"] {
  if (days === null) return null;
  const text = days < 1 ? t.underDay : t.daysShort(days);
  const amount = days < 1 ? t.lessThanDay : t.workingDays(days);
  // Finished work took its days; it did not finish that many days ago.
  return { text, title: state === "finished" ? t.took(amount) : t.inState(t.state[state], amount) };
}

/** A ticket, or a pull request on its own, with its pull requests. Facts and actions are those of the ticket (else the pull). */
function WorkBody({ row, names, w }: { row: Row; names: Names; w: W }) {
  const own = row.ticket ?? row.pulls[0];
  if (!own) return null;
  const ticketPull = row.ticket?.pull;
  // The ticket's own pull request is already in the facts: list it here only when it is not that one.
  const extras = (row.ticket ? row.pulls : row.pulls.slice(1)).filter(
    (p) => !(ticketPull && p.title === ticketPull.title && p.url === ticketPull.url),
  );
  return (
    <>
      <Facts item={own} names={names} w={w} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Actions item={own} w={w} />
        {extras.map((p) => (
          <Ref key={p.id} href={p.url}>
            {`${w.t.pull} ${p.title}`}
          </Ref>
        ))}
      </div>
    </>
  );
}

/**
 * A sorted row's figure: its working days for longest, its start day for oldest, its day for most recent. Nothing when
 * the figure is unknown.
 */
function sortedRight(row: Row, sort: Sort, w: W): Entry["right"] {
  if (sort === "oldest") return dateRight(row.started, w);
  if (sort === "recent") return dateRight(row.day, w);
  if (row.worked === null) return null;
  const n = row.worked;
  if (n < 1) return { text: w.t.underDay, title: w.t.lessThanDay };
  return { text: w.t.daysShort(n), title: w.t.workingDays(n) };
}

function workEntry(row: Row, names: Names, sort: Sort | null | undefined, w: W): Entry {
  return {
    key: row.id,
    memberId: row.memberId,
    name: row.memberId === null ? "" : nameOf(names, row.memberId, w),
    state: row.state,
    title: row.title,
    from: row.from,
    day: row.day,
    right: sort ? sortedRight(row, sort, w) : daysRight(row.days, row.state, w),
    body: <WorkBody row={row} names={names} w={w} />,
  };
}

/** Tasks, presence and meetings: each is one row. Presence is a plain row; its date is the figure. */
function entriesOf(answer: Answer, names: Names, w: W): Entry[] {
  return answer.items.flatMap((item): Entry[] => {
    if (item.kind === "presence") return [presenceEntry(item, names, w)];
    if (item.kind === "task") return [taskEntry(item, names, w)];
    if (item.kind === "meeting") return [meetingEntry(item, names, w)];
    return [];
  });
}

function presenceEntry(item: PresenceItem, names: Names, w: W): Entry {
  return {
    key: itemKey(item),
    memberId: item.memberId,
    name: item.memberId === null ? "" : nameOf(names, item.memberId, w),
    title: w.t.presence[item.status],
    from: null,
    day: item.day,
    right: dateRight(item.day, w),
  };
}

function taskEntry(item: TaskItem, names: Names, w: W): Entry {
  return {
    key: itemKey(item),
    memberId: item.memberId,
    name: item.memberId === null ? "" : nameOf(names, item.memberId, w),
    state: item.done ? "finished" : "inProgress",
    dotWord: item.done ? w.t.state.finished : w.t.open,
    title: item.text,
    from: null,
    day: item.day,
    right: dateRight(item.day, w),
    body: (
      <>
        <Facts item={item} names={names} w={w} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Actions item={item} w={w} />
        </div>
      </>
    ),
  };
}

function meetingEntry(item: MeetingItem, names: Names, w: W): Entry {
  return {
    key: itemKey(item),
    memberId: null,
    name: "",
    title: item.title,
    from: null,
    day: item.day,
    right: dateRight(item.day, w),
    body: (
      <>
        <Facts item={item} names={names} w={w} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Actions item={item} w={w} />
        </div>
      </>
    ),
  };
}

/** The line of one row: dot, person, title, source mark, and the figure. The title is one line, cut with an ellipsis. */
function Line({ e, showInitials, byDate, w }: { e: Entry; showInitials: boolean; byDate: boolean; w: W }) {
  const right = byDate ? (dateRight(e.day, w) ?? { text: w.t.noDate, title: w.t.noDate }) : e.right;
  const word = e.dotWord ?? (e.state ? w.t.state[e.state] : "");
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      {e.state && (
        <span
          role="img"
          aria-label={word}
          title={word}
          className={`inline-block size-2 shrink-0 rounded-full ${DOT[e.state]}`}
        />
      )}
      {showInitials && e.memberId !== null && <Initials name={e.name} small />}
      <bdi className="min-w-0 flex-1 truncate group-open:whitespace-normal group-open:break-words" title={e.title}>
        {e.title}
      </bdi>
      {e.from && <SourceMark from={e.from} />}
      {right && (
        <span className="shrink-0 whitespace-nowrap ps-1 tabular-nums text-dim" title={right.title}>
          {right.text}
        </span>
      )}
    </span>
  );
}

/** One row. Rows with a body open on press; `open` shows one already open (a follow-up points at it). */
function EntryRow({
  e,
  place,
  openId,
  showInitials,
  byDate,
  w,
}: {
  e: Entry;
  place: number;
  openId?: string;
  showInitials: boolean;
  byDate: boolean;
  w: W;
}) {
  if (e.body === undefined) {
    return (
      <li className="ask-row flex h-8 items-center" style={rowStyle(place)}>
        <Line e={e} showInitials={showInitials} byDate={byDate} w={w} />
      </li>
    );
  }
  return (
    <li>
      <details data-row={e.key} open={e.key === openId} className="group ask-row min-w-0" style={rowStyle(place)}>
        <summary className="flex min-h-8 min-w-0 cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden">
          <Line e={e} showInitials={showInitials} byDate={byDate} w={w} />
        </summary>
        <div className="mb-1 grid gap-2 ps-5 text-sm text-dim">{e.body}</div>
      </details>
    </li>
  );
}

/** How many different people the rows name. Two or more put a dot-and-initials on every row. */
const peopleIn = (entries: Entry[]): number =>
  new Set(entries.flatMap((e) => (e.memberId === null ? [] : [e.memberId]))).size;

/**
 * The rows, LIMIT at a time. "N more" shows the rest up to CAP; past CAP the count is written out. An open row past
 * the limit is always shown.
 */
function EntryList({
  entries,
  openId,
  showInitials,
  byDate = false,
  w,
}: {
  entries: Entry[];
  openId?: string;
  showInitials: boolean;
  byDate?: boolean;
  w: W;
}) {
  const [expanded, setExpanded] = useState(false);
  if (entries.length === 0) return null;
  const shown = firstRows(entries, expanded ? CAP : LIMIT, (e) => e.key, openId);
  const hidden = entries.length - shown.length;
  return (
    <>
      <ul className="mt-3 grid gap-1 text-sm">
        {shown.map((e, n) => (
          <EntryRow key={e.key} e={e} place={n} openId={openId} showInitials={showInitials} byDate={byDate} w={w} />
        ))}
      </ul>
      {hidden > 0 && !expanded && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="mt-2 text-sm text-dim underline underline-offset-2 hover:text-ink"
        >
          {w.t.more(hidden)}
        </button>
      )}
      {hidden > 0 && expanded && <p className="mt-2 text-sm text-dim">{w.t.andMore(hidden)}</p>}
    </>
  );
}

/** One column per person, in name order: every person chosen keeps a column, even an empty one. */
function sideColumns(parts: Part[], names: Names, w: W): Column[] {
  const seen = new Map<number, Column>();
  for (const p of parts) {
    for (const g of p.answer.groups) {
      if (g.memberId !== null && !seen.has(g.memberId)) seen.set(g.memberId, { id: g.memberId, name: g.name });
    }
  }
  const cols = [...seen.values()].sort((a, b) => nameOf(names, a.id, w).localeCompare(nameOf(names, b.id, w)));
  if (parts.some((p) => p.answer.items.some((i) => i.memberId === null))) cols.push({ id: null, name: w.t.nobody });
  return cols;
}

/** Side by side: one column per person, each with a name heading and its own rows. */
function SideBySide({
  entries,
  parts,
  names,
  openId,
  reviews,
  w,
}: {
  entries: Entry[];
  parts: Part[];
  names: Names;
  openId?: string;
  reviews?: ReviewFigures[];
  w: W;
}) {
  const columns = sideColumns(parts, names, w);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {columns.map((col) => {
        const review = reviews?.find((r) => r.memberId === col.id);
        return (
          <section key={col.id ?? "nobody"} className="min-w-0">
            <h4 className="text-sm font-medium">{nameOf(names, col.id, w)}</h4>
            {review && <p className="mt-1 text-sm tabular-nums text-dim">{reviewLine(review, w)}</p>}
            <EntryList
              entries={entries.filter((e) => e.memberId === col.id)}
              openId={openId}
              showInitials={false}
              w={w}
            />
          </section>
        );
      })}
    </div>
  );
}

function reviewLine(r: ReviewFigures, w: W): string {
  return w.t.reviewLine(r.reviewsGiven, r.commentsGiven, r.unanswered);
}

/** Reviews: one row per person, in name order. */
function ReviewList({ rows, names, w }: { rows: ReviewFigures[]; names: Names; w: W }) {
  const sorted = [...rows].sort((a, b) => nameOf(names, a.memberId, w).localeCompare(nameOf(names, b.memberId, w)));
  if (sorted.length === 0) return null;
  return (
    <ul className="mt-3 grid gap-2 text-sm">
      {sorted.map((r) => (
        <li key={r.memberId} className="flex flex-wrap items-baseline justify-between gap-x-4 tabular-nums">
          <span className="font-medium">{nameOf(names, r.memberId, w)}</span>
          <span className="text-dim">{reviewLine(r, w)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Bars of counts per person on one shared scale. A null count reads "no figures". */
type Bars = { key: string; name: string; counts: Record<string, number> | null }[];

function ChartBody({ bars, w }: { bars: Bars; w: W }) {
  const sum = (c: Record<string, number>) => Object.values(c).reduce((s, v) => s + v, 0);
  // One shared scale: the largest person total.
  const max = Math.max(0, ...bars.map((b) => (b.counts ? sum(b.counts) : 0)));
  return (
    <ul className="mt-3 grid gap-2">
      {bars.map((b) => (
        <li key={b.key} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] items-center gap-3 text-sm">
          <span className="truncate">{b.name}</span>
          {b.counts === null ? (
            <p className="text-dim">{w.t.noFigures}</p>
          ) : (
            <div>
              <Bar
                max={max}
                label={`${b.name}: ${Object.entries(b.counts)
                  .map(([k, v]) => `${v} ${countLabel(k, w)}`)
                  .join(", ")}`}
                segments={Object.entries(b.counts).map(([k, v]) => ({
                  value: v,
                  color: SEGMENT[k] ?? "bg-dim",
                  title: `${v} ${countLabel(k, w)}`,
                }))}
              />
              <p className="tabular-nums text-dim">
                {Object.entries(b.counts)
                  .filter(([, v]) => v > 0)
                  .map(([k, v]) => `${v} ${countLabel(k, w)}`)
                  .join(" · ") || w.t.none}
              </p>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Reviews chart: reviews given per person, on one scale. */
function ReviewChart({ rows, names, w }: { rows: ReviewFigures[]; names: Names; w: W }) {
  const sorted = [...rows].sort((a, b) => nameOf(names, a.memberId, w).localeCompare(nameOf(names, b.memberId, w)));
  const max = Math.max(0, ...sorted.map((r) => r.reviewsGiven));
  return (
    <ul className="mt-3 grid gap-2">
      {sorted.map((r) => {
        const name = nameOf(names, r.memberId, w);
        const given = w.t.reviewsGiven(r.reviewsGiven);
        return (
          <li key={r.memberId} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] items-center gap-3 text-sm">
            <span className="truncate">{name}</span>
            <div>
              <Bar
                max={max}
                label={`${name}: ${given}`}
                segments={[{ value: r.reviewsGiven, color: "bg-brand", title: given }]}
              />
              <p className="tabular-nums">{given}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Work counts per person come from the rows, so a ticket and its pull requests count once. */
function workBars(rows: Row[], parts: Part[], names: Names, w: W): Bars {
  return sideColumns(parts, names, w).map((col) => {
    const counts: Record<State, number> = { finished: 0, inProgress: 0, blocked: 0 };
    for (const r of rows) if (r.memberId === col.id) counts[r.state] += 1;
    // No rows, and the engine could not count them (an account not linked): unknown, not none.
    const groups = parts.filter(isWorkPart).flatMap((p) => p.answer.groups.filter((g) => g.memberId === col.id));
    const unknown =
      !rows.some((r) => r.memberId === col.id) && groups.length > 0 && groups.every((g) => g.counts === null);
    return {
      key: col.id === null ? "nobody" : `member-${col.id}`,
      name: nameOf(names, col.id, w),
      counts: unknown ? null : counts,
    };
  });
}

const isWorkPart = (p: Part): boolean => p.answer.query.what === "tickets" || p.answer.query.what === "pulls";

/** The rows in timeline order: by day, the undated last; then by name. */
function byDay(entries: Entry[]): Entry[] {
  const cmpDay = (a: string | null, b: string | null): number =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1;
  return [...entries].sort((a, b) => cmpDay(a.day, b.day) || a.name.localeCompare(b.name));
}

/**
 * The answer, from ready-made pieces: one list of rows, or one column per person, or the same rows by day, or a chart.
 * `openId` is the row to show open (see the row keys). Presentational: nothing is fetched here.
 */
export function AskAnswer({
  response,
  members,
  view,
  openId,
  t = en.ask,
  locale = "en-GB",
}: {
  response: Response;
  members: { id: number; name: string }[];
  view: View;
  openId?: string;
  t?: W["t"];
  locale?: string;
}) {
  const w: W = { t, locale };
  const names: Names = new Map(members.map((m) => [m.id, m.name] as const));
  const { parts } = response;

  const reviewParts = parts.filter((p) => p.answer.query.what === "reviews");
  if (reviewParts.length > 0) {
    const rows = reviewParts.flatMap((p) => p.answer.reviews?.rows ?? []);
    if (view === "chart") return <ReviewChart rows={rows} names={names} w={w} />;
    if (view === "sideBySide") return <SideBySide entries={[]} parts={parts} names={names} reviews={rows} w={w} />;
    return <ReviewList rows={rows} names={names} w={w} />;
  }

  const work = workRows(response, members);
  const entries = [
    ...work.map((r) => workEntry(r, names, response.sort, w)),
    ...parts.filter((p) => !isWorkPart(p)).flatMap((p) => entriesOf(p.answer, names, w)),
  ];

  if (view === "chart") {
    const bars: Bars = parts.some(isWorkPart)
      ? workBars(work, parts, names, w)
      : parts
          .flatMap((p) => p.answer.groups)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((g) => ({ key: g.name || t.nobody, name: g.name || t.nobody, counts: g.counts }));
    return <ChartBody bars={bars} w={w} />;
  }
  if (view === "sideBySide") {
    return <SideBySide entries={entries} parts={parts} names={names} openId={openId} w={w} />;
  }
  const timeline = view === "timeline";
  const list = timeline ? byDay(entries) : entries;
  return <EntryList entries={list} openId={openId} showInitials={peopleIn(list) >= 2} byDate={timeline} w={w} />;
}
