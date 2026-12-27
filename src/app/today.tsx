import Link from "next/link";
import { Fragment } from "react";
import { SourceMark } from "@/components/source";
import { TicketText } from "@/components/ticket-text";
import { buttonClass, Info, Initials, Panel, PRESENCE_META } from "@/components/ui";
import { type Attention, type Away, inDays, type TeamGroup, type TodayPerson, type TodayRow } from "@/lib/brief";
import { addDays, formatDay } from "@/lib/dates";
import { type PresenceStatus, WORKING_STATUSES } from "@/lib/types";
import { LETTER } from "./presence/cells";

const STATE: Record<TodayRow["state"], { label: string; tone: string }> = {
  blocked: { label: "Blocked", tone: "bg-spark text-on-spark" },
  review: { label: "In review", tone: "bg-review text-panel" },
  progress: { label: "In progress", tone: "bg-brand/10 text-brand" },
  done: { label: "Done", tone: "bg-sunk text-dim" },
};

/** Days on a short line: under a day says so, otherwise whole days. */
const short = (n: number) => (n < 0.75 ? "<1d" : `${Math.round(n)}d`);

/** Five segments, one per day. Under three quarters of a day fills none. The words behind it sit in the title. */
function DaysBar({ row }: { row: TodayRow }) {
  const { days, state, over, usual } = row;
  if (days === null) return null;
  const filled = days < 0.75 ? 0 : Math.min(5, Math.round(days));
  const fill = state === "blocked" ? "bg-spark" : state === "done" ? "bg-dim/50" : over ? "bg-accent" : "bg-brand";
  const label =
    state === "blocked"
      ? `Blocked for ${inDays(days)}`
      : usual === null
        ? inDays(days)
        : `${inDays(days)}; similar work usually takes up to ${usual.toFixed(1)} days (${row.n} finished)`;
  return (
    <div className="flex items-center gap-2 whitespace-nowrap">
      <span role="img" aria-label={label} title={label} className="flex gap-0.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-2 w-3 rounded-sm ${i < filled ? fill : "bg-sunk"}`} />
        ))}
      </span>
      <span className="w-9 text-right tabular-nums">{short(days)}</span>
    </div>
  );
}

/** Where someone is today, as a small badge on their avatar. An empty ring when not marked. */
function PresenceBadge({ status }: { status: PresenceStatus | null }) {
  const label = status ? PRESENCE_META[status].label : "Not marked";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full text-xs font-semibold leading-none ${
        status ? `border-2 border-panel ${PRESENCE_META[status].bg} ${LETTER[status]}` : "border border-dim bg-panel"
      }`}
    >
      {status && PRESENCE_META[status].letter}
    </span>
  );
}

function PersonCell({ person, where }: { person: TodayPerson; where: boolean }) {
  const { member, status } = person;
  if (!member) return <span className="font-medium text-dim">No owner</span>;
  return (
    <Link href={`/people/${member.id}`} className="flex items-center gap-2 font-medium hover:underline">
      <span className="relative shrink-0">
        <Initials name={member.name} />
        {where && <PresenceBadge status={status} />}
      </span>
      <bdi>{member.name}</bdi>
      {where && status && !WORKING_STATUSES.includes(status) && (
        <span className="text-xs font-normal text-dim">{PRESENCE_META[status].label}</span>
      )}
    </Link>
  );
}

function RowCells({ row, links }: { row: TodayRow; links?: Record<string, string> }) {
  const done = row.state === "done";
  const chip = STATE[row.state];
  return (
    <>
      <td className="whitespace-nowrap py-2 pr-3 align-middle">
        {row.ticket && (
          <a
            href={row.href}
            target="_blank"
            rel="noreferrer"
            className={`font-medium underline underline-offset-2 ${done ? "text-dim" : ""}`}
          >
            {row.ticket}
          </a>
        )}
      </td>
      <td className="w-full max-w-0 py-2 pr-3 align-middle">
        <div className="flex min-w-0 items-center gap-2">
          <bdi title={row.title} className={`min-w-0 truncate ${done ? "text-dim" : ""}`}>
            <TicketText text={row.title} links={links} />
          </bdi>
          {!row.ticket && (
            <>
              <a
                href={row.href}
                target="_blank"
                rel="noreferrer"
                aria-label="Open pull request"
                title="Open pull request"
                className="shrink-0 text-base leading-none"
              >
                →
              </a>
              <SourceMark from="github" />
            </>
          )}
        </div>
      </td>
      <td className="whitespace-nowrap py-2 pr-3 align-middle">
        <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${chip.tone}`}>{chip.label}</span>
      </td>
      <td className="whitespace-nowrap py-2 pr-3 align-middle">
        <DaysBar row={row} />
      </td>
      <td className="whitespace-nowrap py-2 pr-4 align-middle">
        <div className="flex items-center gap-3">
          {row.over && <span className="text-accent">Slow</span>}
          {row.wait && (
            <a
              href={row.wait.href}
              target="_blank"
              rel="noreferrer"
              title="Open pull request"
              className="flex items-center gap-1 underline underline-offset-2"
            >
              {`Review ${short(row.wait.days)}`}
              <SourceMark from="github" />
            </a>
          )}
        </div>
      </td>
    </>
  );
}

/** One person's rows. The first row carries the avatar and name; a blocked row is tinted. */
function PersonRows({
  person,
  index,
  work,
  where,
  links,
}: {
  person: TodayPerson;
  /** Place in the table: everyone after the first gets a rule above them. */
  index: number;
  work: boolean;
  where: boolean;
  links?: Record<string, string>;
}) {
  const rows: (TodayRow | null)[] = work && person.rows.length ? person.rows : [null];
  const name = person.member?.name ?? "No owner";
  return (
    <>
      {rows.map((row, i) => (
        <tr
          key={row?.id ?? "none"}
          className={`${work ? "h-12" : ""} ${row?.state === "blocked" ? "bg-blocked-soft" : ""} ${i === 0 && index > 0 ? "border-t border-line" : ""}`}
        >
          <td className="whitespace-nowrap py-2 pl-4 pr-3 align-middle">
            {i === 0 ? <PersonCell person={person} where={where} /> : <span className="sr-only">{name}</span>}
          </td>
          {work &&
            (row ? (
              <RowCells row={row} links={links} />
            ) : (
              <td colSpan={5} className="py-2 pr-4 text-dim">
                No ticket
              </td>
            ))}
        </tr>
      ))}
    </>
  );
}

/**
 * Who is on the team and what each person has under way or waiting, in one table. Without Jira and waiting pull
 * requests only the Person column shows. `where` is off on a day off with nobody marked, so no badge says "Not marked".
 */
export function TodayTable({
  people,
  groups = [],
  work,
  where = true,
  links,
}: {
  people: TodayPerson[];
  groups?: TeamGroup[];
  work: boolean;
  where?: boolean;
  /** Jira keys to link, from ticketLinks. */
  links?: Record<string, string>;
}) {
  const cols = work ? 6 : 1;
  const byGroup = groups.map((g) => {
    const ids = new Set(g.members.map((m) => m.id));
    return { key: g.name, title: g.title, list: people.filter((p) => p.member !== null && ids.has(p.member.id)) };
  });
  const all: { key: string; title: string | null; list: TodayPerson[] }[] = groups.length
    ? [...byGroup, { key: "No owner", title: null, list: people.filter((p) => p.member === null) }]
    : [{ key: "all", title: null, list: people }];
  const sections = all.filter((sec) => sec.list.length > 0);
  const usual = people.some((p) => p.rows.some((r) => r.usual !== null));
  return (
    <section className="min-w-0">
      <div className="overflow-x-auto rounded-[10px] border border-line bg-panel shadow-card">
        <table className={`w-full text-sm ${work ? "min-w-[760px]" : ""}`}>
          <thead className="text-left text-dim">
            <tr className="border-b border-line">
              <th className="py-2 pl-4 pr-3 text-left font-medium">Person</th>
              {work && (
                <>
                  <th colSpan={2} className="whitespace-nowrap py-2 pr-3 text-left font-medium">
                    Ticket
                    <SourceMark from="jira" />
                  </th>
                  <th className="py-2 pr-3 text-left font-medium">Status</th>
                  <th className="whitespace-nowrap py-2 pr-3 text-left font-medium">
                    <span className="inline-flex items-center gap-2">
                      Days
                      {usual && <Info>Slow: longer than 85% of similar finished work took.</Info>}
                    </span>
                  </th>
                  <th className="py-2 pr-4 text-left font-medium">
                    <span className="sr-only">Flags</span>
                  </th>
                </>
              )}
            </tr>
          </thead>
          {sections.map((sec) => (
            <Fragment key={sec.key}>
              {sec.title && (
                <tbody>
                  <tr className="bg-sunk">
                    <th colSpan={cols} className="py-1.5 pl-4 pr-4 text-left text-xs font-semibold text-dim">
                      {sec.title}
                    </th>
                  </tr>
                </tbody>
              )}
              {sec.list.map((p) => (
                <tbody key={p.member?.id ?? "none"}>
                  <PersonRows person={p} index={people.indexOf(p)} work={work} where={where} links={links} />
                </tbody>
              ))}
            </Fragment>
          ))}
        </table>
      </div>
    </section>
  );
}

const dayName = (d: string) => formatDay(d, { weekday: "short" });
const dayMonth = (d: string) => formatDay(d, { day: "numeric", month: "short" });

/** "Thu", "Thu–Fri", or dates once the run reaches a week on. */
function awayRange(a: Away, day: string): string {
  if (a.to >= addDays(day, 7)) return `${dayMonth(a.from)}–${dayMonth(a.to)}`;
  return a.from === a.to ? dayName(a.from) : `${dayName(a.from)}–${dayName(a.to)}`;
}

/** Who is away in the coming week, and when. `thin` is the thin day to link; `mark` offers the presence page. */
export function AwayCard({
  away,
  day,
  thin,
  mark = false,
}: {
  away: Away[];
  day: string;
  thin?: Attention;
  mark?: boolean;
}) {
  return (
    <Panel
      title="Away"
      actions={
        mark ? (
          <Link href="/presence" className={buttonClass.plain}>
            Mark today
          </Link>
        ) : null
      }
    >
      {thin && (
        <Link href={thin.href} className="mb-3 block truncate rounded-lg bg-sunk px-3 py-2 text-sm hover:underline">
          {thin.title}
        </Link>
      )}
      {away.length === 0 ? (
        <p className="text-dim">Nobody</p>
      ) : (
        <ul className="divide-y divide-line">
          {away.map((a) => (
            <li key={a.member.id} className="flex min-w-0 items-center justify-between gap-3 py-2">
              <Link href={`/people/${a.member.id}`} className="min-w-0 truncate font-medium hover:underline">
                <bdi>{a.member.name}</bdi>
              </Link>
              <span className="shrink-0 text-sm tabular-nums text-dim">{awayRange(a, day)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
