import Link from "next/link";
import type { ReactNode } from "react";
import { Initials } from "@/components/ui";
import type { Unit } from "@/lib/metrics";
import type { en } from "@/strings/en";
import { Avatar, heading } from "../today";

type Words = typeof en.team;

export interface PersonLine {
  id: number;
  name: string;
  /** The presence word, or null when nothing is said about today. */
  sub: string | null;
  /** What is left in the sprint, or "" when that is not known. */
  end: string;
}

export interface TaskLine {
  id: string;
  /** A ticket key, or the word for a meeting task. */
  key: string;
  title: string;
  status: string;
  /** The status is a meeting's title, which may wrap. */
  long?: boolean;
  blocked?: boolean;
}

/** The middle column: every active person with what they have left. */
export function PeopleList({
  title,
  tools,
  notice,
  rows,
  selected,
}: {
  title: string;
  /** Links to the team's other views and the Manage team button. */
  tools: ReactNode;
  notice: ReactNode;
  rows: PersonLine[];
  selected: number;
}) {
  return (
    <section className="flex w-[372px] shrink-0 flex-col border-e border-line max-[900px]:w-full max-[900px]:border-0">
      <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3.5">
        <h2 className="text-xl font-semibold tracking-[-0.01em]">{title}</h2>
      </header>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pb-3.5 text-sm">{tools}</div>
      {notice}
      <div className="flex flex-col gap-0.5 px-2.5 pb-5">
        {rows.map((row) => {
          const on = row.id === selected;
          return (
            <Link
              key={row.id}
              href={`/team?person=${row.id}`}
              aria-current={on ? "true" : undefined}
              className={`flex items-start gap-3 rounded-[10px] px-2.5 py-[13px] ${on ? "bg-sel" : "hover:bg-sel/55"}`}
            >
              <Avatar name={row.name} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]">
                <span className="font-medium leading-[1.35]">
                  <span dir="auto">{row.name}</span>
                </span>
                {row.sub !== null && <span className="text-sm text-dim">{row.sub}</span>}
              </span>
              <span className="whitespace-nowrap text-[13px] text-dim">{row.end}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

export function PersonDetail({
  t,
  name,
  who,
  load,
  instead,
  tasks,
  links,
}: {
  t: Words;
  name: string;
  /** Role and presence word. */
  who: string;
  /** The sprint bar's figures; `max` is the largest total in the team, so all bars share one scale. */
  load: { done: number; progress: number; notStarted: number; max: number; unit: Unit } | null;
  /** Shown in place of the bar when there are no figures. */
  instead: ReactNode;
  tasks: TaskLine[];
  links: ReactNode;
}) {
  const parts = load
    ? (
        [
          ["done", load.done, "bg-dim"],
          ["progress", load.progress, "bg-brand"],
          ["notStarted", load.notStarted, "bg-brand/45"],
        ] as const
      ).filter(([, value]) => value > 0)
    : [];
  return (
    <>
      <div className="flex items-center gap-[18px]">
        <span className="shrink-0 [&>span]:size-[60px] [&>span]:text-[23px] [&>span]:font-semibold">
          <Initials name={name} />
        </span>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h1 className="text-[30px] font-semibold leading-[1.2] tracking-[-0.015em]">
            <span dir="auto">{name}</span>
          </h1>
          {who && (
            <p className="mt-0.5 text-dim">
              <bdi>{who}</bdi>
            </p>
          )}
        </div>
      </div>
      <div>
        <h2 className={heading}>{t.load}</h2>
        {load ? (
          <>
            <div className="flex h-3.5 gap-[3px]">
              {parts.map(([part, value, color]) => (
                <span
                  key={part}
                  data-part={part}
                  className={`rounded-[3px] ${color}`}
                  style={{ width: `${(value / load.max) * 100}%` }}
                />
              ))}
              <span className="flex-1 rounded-[3px] bg-track" />
            </div>
            <p className="mt-2.5 text-sm text-dim">
              {t.loadText(load.done, load.progress, load.notStarted, load.unit)}
            </p>
          </>
        ) : (
          <div className="text-sm text-dim">{instead}</div>
        )}
      </div>
      <div>
        <h2 className={heading}>{t.tasks}</h2>
        {tasks.length === 0 && <p className="text-sm text-dim">{t.noTasks}</p>}
        {tasks.map((task) => (
          <div key={task.id} data-task className="flex gap-4 border-t border-line py-[13px]">
            <span className="min-w-[72px] shrink-0 whitespace-nowrap text-sm text-dim">
              <bdi dir="ltr">{task.key}</bdi>
            </span>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span dir="auto">{task.title}</span>
            </span>
            <span
              className={`text-sm ${task.long ? "max-w-[40%] [overflow-wrap:anywhere]" : "whitespace-nowrap"} ${task.blocked ? "text-accent" : "text-dim"}`}
            >
              <span dir="auto">{task.status}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">{links}</div>
    </>
  );
}
