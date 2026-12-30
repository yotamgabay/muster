import Link from "next/link";
import type { ReactNode } from "react";
import { TicketText } from "@/components/ticket-text";
import { Button, buttonClass, Initials } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import type { Doing, Pace, PullItem, Stages, TaskItem, TodayItem } from "@/lib/today";
import type { en } from "@/strings/en";
import { dirOf, mmss, shown } from "./meetings/shared";
import { snooze } from "./today-actions";

type Words = typeof en.today;

export type Tone = "warn" | "ok" | "mut";
export const SUB: Record<Tone, string> = { warn: "text-accent", ok: "text-ok", mut: "text-dim" };

export interface ListRow {
  item: TodayItem;
  title: string;
  sub: string;
  tone: Tone;
  /** Who the avatar is for; null draws the dashed "?" of nobody. */
  who: string | null;
}

/** A round avatar at the given size; a dashed question mark for nobody. */
export function Avatar({ name, small = false }: { name: string | null; small?: boolean }) {
  const size = small
    ? "[&>span]:size-7 [&>span]:text-xs [&>span]:font-semibold"
    : "[&>span]:size-[34px] [&>span]:text-xs [&>span]:font-semibold";
  return (
    <span className={`shrink-0 ${size}`}>
      {name === null ? (
        <span
          aria-hidden
          className={`grid place-items-center rounded-full border-[1.5px] border-dashed border-accent text-xs font-semibold text-accent ${small ? "size-7" : "size-[34px]"}`}
        >
          ?
        </span>
      ) : (
        <Initials name={name} />
      )}
    </span>
  );
}

function SprintBlock({ pace, t, locale }: { pace: Pace; t: Words; locale: string }) {
  const { name, total, done, day, days, behind, end, ended, unit } = pace;
  const fill = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div className="mx-5 mb-3.5 border-b border-line pb-[18px]">
      <div className="flex flex-wrap justify-between gap-x-3 text-sm">
        <span className="[overflow-wrap:anywhere]">
          <bdi>{name}</bdi>
          {days > 0 && t.dayOf(day, days)}
        </span>
        <span className="text-dim">{(unit === "days" ? t.estimated : t.tickets)(done, total)}</span>
      </div>
      <div className="relative mt-2.5 h-2 rounded bg-track">
        <div data-fill className="absolute inset-y-0 start-0 rounded bg-brand" style={{ width: `${fill}%` }} />
        {days > 0 && (
          <div
            data-marker
            className="absolute -inset-y-1 w-0.5 bg-ink"
            style={{ insetInlineStart: `${Math.round((day / days) * 100)}%` }}
          />
        )}
      </div>
      <p className="mt-[9px] text-[13px] text-dim">
        {ended
          ? t.ended(formatDay(end, { day: "numeric", month: "short" }, locale))
          : `${
              days > 0 && total > 0
                ? `${behind ? (unit === "days" ? t.behindDays : t.behindTickets)(behind) : t.onPace} `
                : ""
            }${t.ends(formatDay(end, { weekday: "long" }, locale))}`}
      </p>
    </div>
  );
}

/** The middle column: the count, the sprint, what needs the lead, and what each person is doing. */
export function TodayList({
  t,
  locale,
  presence,
  footer,
  notice,
  pace,
  empty,
  rows,
  selected,
  people,
}: {
  t: Words;
  locale: string;
  presence: typeof en.presence;
  /** Quiet links under the list, such as Copy as text and Start standup. */
  footer: ReactNode;
  /** The sync line and the sample team notice, under the header. */
  notice: ReactNode;
  pace: Pace | null;
  /** Shown in place of the sprint when there is none. */
  empty: ReactNode;
  rows: ListRow[];
  selected: string | null;
  people: Doing[];
}) {
  return (
    <section className="flex w-[372px] shrink-0 flex-col border-e border-line max-[900px]:w-full max-[900px]:border-0">
      <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3.5">
        <h2 className="text-xl font-semibold tracking-[-0.01em]">{t.listTitle(rows.length)}</h2>
      </header>
      {notice}
      {pace ? <SprintBlock pace={pace} t={t} locale={locale} /> : empty}
      <div className="flex flex-col gap-0.5 px-2.5 pb-5">
        {rows.map(({ item, title, sub, tone, who }) => {
          const on = item.id === selected;
          return (
            <Link
              key={item.id}
              href={
                item.kind === "meeting"
                  ? `/meetings/${item.meetingId}${item.line === null ? "" : `#l${item.line}`}`
                  : `/?item=${encodeURIComponent(item.id)}`
              }
              aria-current={on ? "true" : undefined}
              className={`flex items-start gap-3 rounded-[10px] px-2.5 py-[13px] ${on ? "bg-sel" : "hover:bg-sel/55"}`}
            >
              <Avatar name={who} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]">
                <span className="font-medium leading-[1.35]">
                  <span dir="auto">{title}</span>
                </span>
                <span className={`text-sm ${SUB[tone]}`}>
                  <span dir="auto">{sub}</span>
                </span>
              </span>
            </Link>
          );
        })}
      </div>
      {footer && <div className="mx-5 mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">{footer}</div>}
      {people.length > 0 && (
        <div className="mx-5 mb-5 border-t border-line pt-[18px]">
          <h2 className="mb-1.5 text-[15px] font-semibold">{t.now}</h2>
          {people.map((p) => (
            <Link
              key={p.member.id}
              href={`/people/${p.member.id}`}
              className="flex gap-3 py-1.5 text-sm hover:underline"
            >
              <span className="w-[52px] shrink-0 text-dim [overflow-wrap:anywhere]">
                <bdi>{p.name}</bdi>
              </span>
              <span className="min-w-0 flex-1 truncate">
                <span dir="auto">
                  {p.away ? presence[p.away] : (p.title ?? (p.member.jiraAccountId ? t.noTicket : t.notLinked))}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

export function Why({ tone, children }: { tone: Tone; children: ReactNode }) {
  const look = tone === "warn" ? "bg-warn-soft text-accent" : tone === "ok" ? "bg-sel text-ok" : "bg-sel text-brand";
  return <p className={`self-start rounded-md px-2.5 py-1 text-sm font-medium ${look}`}>{children}</p>;
}

export function Title({ text, links }: { text: string; links: Record<string, string> }) {
  return (
    <h1 className="text-[30px] font-semibold leading-[1.2] tracking-[-0.015em] [overflow-wrap:anywhere]">
      <span dir="auto">
        <TicketText text={text} links={links} />
      </span>
    </h1>
  );
}

export const heading = "mb-3 text-[15px] font-semibold";

export interface Said {
  meetingId: number;
  n: number;
  at: number | null;
  text: string;
  speaker: string;
  meeting: string;
}

/** The newest thing said about the ticket in a meeting. */
function LastSaid({ said, t }: { said: Said; t: Words }) {
  return (
    <div>
      <h2 className={heading}>{t.lastSaid}</h2>
      <div dir={dirOf(said.text)} className="rounded-xl bg-side px-[22px] py-5">
        <p dir="auto" className="text-lg leading-[1.55] [overflow-wrap:anywhere]">
          {shown(said.text)}
        </p>
        <Link href={`/meetings/${said.meetingId}#l${said.n}`} className="mt-2.5 block min-h-7 text-sm text-brand">
          <bdi>{said.speaker}</bdi>, <bdi>{said.meeting}</bdi>
          {said.at !== null && (
            <>
              , <bdi dir="ltr">{mmss(said.at)}</bdi>
            </>
          )}
        </Link>
      </div>
    </div>
  );
}

function Actions({ href, label, id, t }: { href: string; label: string; id: string; t: Words }) {
  return (
    <div className="flex flex-wrap gap-2.5">
      {href && (
        <a href={href} target="_blank" rel="noreferrer" className={buttonClass.primary}>
          {label}
        </a>
      )}
      <form action={snooze.bind(null, id)}>
        <Button type="submit">{t.snooze}</Button>
      </form>
    </div>
  );
}

export function TaskDetail({
  item,
  t,
  who,
  stages,
  said,
  links,
}: {
  item: TaskItem;
  t: Words;
  who: string;
  stages: Stages;
  said: Said | null;
  links: Record<string, string>;
}) {
  const time = t.duration(item.days);
  return (
    <>
      <div className="flex flex-col gap-3">
        <Why tone="warn">{item.kind === "blocked" ? t.noProgress(time) : t.slow(time)}</Why>
        <Title text={item.issue.summary} links={links} />
        <p className="text-dim">
          <bdi dir="ltr">{item.issue.key}</bdi>, <bdi>{who}</bdi>
        </p>
      </div>
      <div>
        <h2 className={heading}>{t.path}</h2>
        <div className="flex gap-1">
          {t.stages.map((name, i) => {
            const days = stages.days[i] ?? null;
            // Both kinds of task item are stuck, so the current stage is in the warning colour.
            const bar = i === stages.current ? "bg-spark" : i < stages.current ? "bg-dim" : "bg-track";
            return (
              <div key={name} className="min-w-0" style={{ flex: `${Math.max(1.3, days ?? 0)} 1 0` }}>
                <div className={`h-3 rounded-[3px] ${bar}`} />
                <p className="mt-[9px] text-sm font-medium">{name}</p>
                <p className="text-[13px] text-dim">{days === null ? t.notYet : t.duration(days)}</p>
              </div>
            );
          })}
        </div>
      </div>
      {said && <LastSaid said={said} t={t} />}
      <Actions href={item.issue.url} label={t.jira} id={item.id} t={t} />
    </>
  );
}

export function PullDetail({
  item,
  t,
  why,
  tone,
  author,
  reviewer,
  checks,
  approvers,
  said,
  links,
}: {
  item: PullItem;
  t: Words;
  why: string;
  tone: Tone;
  author: string;
  reviewer: string | null;
  checks: "passed" | "failed" | null;
  approvers: string[];
  said: Said | null;
  links: Record<string, string>;
}) {
  const { pull } = item;
  const lines = pull.additions + pull.deletions;
  const added = lines ? Math.round((pull.additions / lines) * 100) : 0;
  const block = checks === "passed" ? "bg-brand" : checks === "failed" ? "bg-spark" : "bg-track";
  return (
    <>
      <div className="flex flex-col gap-3">
        <Why tone={tone}>{why}</Why>
        <Title text={pull.title} links={links} />
        <p className="text-dim">
          <bdi dir="ltr">#{pull.number}</bdi>, <bdi>{reviewer ? `${author} → ${reviewer}` : author}</bdi>
        </p>
      </div>
      <div className="grid grid-cols-3 gap-7 max-[900px]:grid-cols-1">
        <div>
          <h2 className={heading}>{t.checks}</h2>
          <div className={`h-7 rounded ${block}`} />
          <p className="mt-2.5 text-sm text-dim">
            {checks === "passed" ? t.passed : checks === "failed" ? t.failed : t.noChecks}
          </p>
        </div>
        <div>
          <h2 className={heading}>{t.approvals}</h2>
          <div className="flex min-h-7 flex-wrap gap-1.5">
            {approvers.map((name) => (
              <span key={name} title={name}>
                <Avatar name={name} small />
              </span>
            ))}
          </div>
          <p className="mt-2.5 text-sm text-dim">{t.approved(approvers.length)}</p>
        </div>
        <div>
          <h2 className={heading}>{t.size}</h2>
          <div dir="ltr" className="flex h-7 items-center gap-0.5">
            {pull.additions > 0 && <span className="h-3 rounded-[3px] bg-brand" style={{ width: `${added}%` }} />}
            {pull.deletions > 0 && <span className="h-3 rounded-[3px] bg-dim" style={{ width: `${100 - added}%` }} />}
          </div>
          <p className="mt-2.5 text-sm text-dim">
            <bdi dir="ltr">{`+${pull.additions}  −${pull.deletions}`}</bdi>
          </p>
        </div>
      </div>
      {said && <LastSaid said={said} t={t} />}
      <Actions href={pull.url} label={t.github} id={item.id} t={t} />
    </>
  );
}
