import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui";
import type { QueueRow } from "@/lib/review-queue";
import type { PullActivity } from "@/lib/types";
import type { en } from "@/strings/en";
import { Avatar, heading, SUB, Title, type Tone, Why } from "../today";

type Words = typeof en.reviews;
type Commit = PullActivity["commits"][number];

export interface QueueLine {
  id: string;
  title: string;
  status: string;
  tone: Tone;
  author: string;
}

const note = "mt-2.5 text-sm text-dim";

/** The middle column: every open pull request with its one status line. */
export function QueueList({
  t,
  title,
  notice,
  empty,
  rows,
  selected,
}: {
  t: Words;
  title: string;
  notice: ReactNode;
  /** Shown when there are no rows. */
  empty: ReactNode;
  rows: QueueLine[];
  selected: string | null;
}) {
  return (
    <section className="flex w-[372px] shrink-0 flex-col border-e border-line max-[900px]:w-full max-[900px]:border-0">
      <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3.5">
        <h2 className="text-xl font-semibold tracking-[-0.01em]">{title}</h2>
        <Link href="/reviews/figures" className="text-sm text-brand hover:underline">
          {t.figures}
        </Link>
      </header>
      {notice}
      {rows.length === 0 && empty}
      <div className="flex flex-col gap-0.5 px-2.5 pb-5">
        {rows.map((row) => {
          const on = row.id === selected;
          return (
            <Link
              key={row.id}
              href={`/reviews?pr=${encodeURIComponent(row.id)}`}
              aria-current={on ? "true" : undefined}
              className={`flex items-start gap-3 rounded-[10px] px-2.5 py-[13px] ${on ? "bg-sel" : "hover:bg-sel/55"}`}
            >
              <Avatar name={row.author} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]">
                <span className="font-medium leading-[1.35]">
                  <span dir="auto">{row.title}</span>
                </span>
                <span className={`text-sm ${SUB[row.tone]}`}>
                  <span dir="auto">{row.status}</span>
                </span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/** One block per check. A sync from before the counts were kept has one block for the last commit's result. */
function Checks({
  commit,
  t,
  today,
  unread,
}: {
  commit: Commit | undefined;
  t: Words;
  today: typeof en.today;
  /** No activity is stored, so nothing about the checks is known. */
  unread: boolean;
}) {
  const { passed, failed, running } = commit?.runs ?? { passed: 0, failed: 0, running: 0 };
  const total = passed + failed + running;
  const result = commit?.checks ?? null;
  const blocks = total
    ? [
        ...Array<string>(passed).fill("bg-brand"),
        ...Array<string>(failed).fill("bg-spark"),
        ...Array<string>(running).fill("bg-track"),
      ]
    : [result === "passed" ? "bg-brand" : result === "failed" ? "bg-spark" : "bg-track"];
  const text = unread
    ? t.unknown
    : total
      ? failed
        ? t.passedFailed(passed, failed)
        : running
          ? t.passedRunning(passed, running)
          : t.allPassed(total)
      : result === "passed"
        ? today.passed
        : result === "failed"
          ? today.failed
          : today.noChecks;
  return (
    <div>
      <h2 className={heading}>{today.checks}</h2>
      <div className={`flex overflow-hidden ${total > 20 ? "gap-px" : "gap-1"}`}>
        {blocks.map((color, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: the blocks have no identity beyond their place.
            key={i}
            data-check
            className={`h-7 min-w-0 flex-1 rounded ${color}`}
          />
        ))}
      </div>
      <p className={note}>{text}</p>
    </div>
  );
}

export function QueueDetail({
  row,
  t,
  today,
  status,
  who,
  links,
  commit,
  approvers,
  files,
}: {
  row: QueueRow;
  t: Words;
  today: typeof en.today;
  status: string;
  who: string;
  links: Record<string, string>;
  commit: Commit | undefined;
  /** Full names of those who approved. */
  approvers: string[];
  /** Undefined when the last sync did not read them. */
  files: PullActivity["files"];
}) {
  const { pull } = row;
  const unread = row.state === "unread";
  const scale = Math.max(380, pull.additions + pull.deletions);
  const most = Math.max(170, ...(files ?? []).map((f) => f.lines));
  return (
    <>
      <div className="flex flex-col gap-3">
        <Why tone={row.tone}>{status}</Why>
        <Title text={pull.title} links={links} />
        <p className="text-dim">
          <bdi dir="ltr">#{pull.number}</bdi>, <bdi>{who}</bdi>
        </p>
      </div>
      <div className="grid grid-cols-3 gap-7 max-[900px]:grid-cols-1">
        <Checks commit={commit} t={t} today={today} unread={unread} />
        <div>
          <h2 className={heading}>{today.approvals}</h2>
          <div className="flex min-h-7 flex-wrap gap-1.5">
            {approvers.map((name) => (
              <span key={name} title={name}>
                <Avatar name={name} small />
              </span>
            ))}
            {Array.from({ length: Math.max(0, row.need - approvers.length) }, (_, i) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: empty places are all alike.
                key={i}
                aria-hidden
                data-missing
                className="size-7 rounded-full border-[1.5px] border-dashed border-dim"
              />
            ))}
          </div>
          <p className={note}>
            {unread ? t.unknown : row.need ? t.approvalsOf(approvers.length, row.need) : t.noneAsked}
          </p>
        </div>
        <div>
          <h2 className={heading}>{today.size}</h2>
          <div dir="ltr" className="flex h-7 items-center gap-0.5">
            <span
              className="h-3 rounded-[3px] bg-brand"
              style={{ width: `${Math.max(3, (pull.additions / scale) * 100)}%` }}
            />
            <span className="h-3 rounded-[3px] bg-dim" style={{ width: `${(pull.deletions / scale) * 100}%` }} />
          </div>
          <p dir="ltr" className={`${note} text-start whitespace-pre-wrap`}>
            {`+${pull.additions}  −${pull.deletions}`}
          </p>
        </div>
      </div>
      <div>
        <h2 className={heading}>{t.files}</h2>
        {files === undefined ? (
          <p className="text-sm text-dim">{t.noFiles}</p>
        ) : (
          files.map((f) => (
            <div key={f.path} dir="ltr" className="flex items-center gap-4 border-t border-line py-2.5">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{f.path}</span>
              <span className="h-1.5 w-[140px] shrink-0 overflow-hidden rounded-[3px] bg-track">
                <span className="block h-full bg-brand" style={{ width: `${(f.lines / most) * 100}%` }} />
              </span>
              <span className="w-9 shrink-0 text-end text-sm text-dim">{f.lines}</span>
            </div>
          ))
        )}
      </div>
      <div className="flex flex-wrap gap-2.5">
        <a href={pull.url} target="_blank" rel="noreferrer" className={buttonClass.primary}>
          {today.github}
        </a>
      </div>
    </>
  );
}
