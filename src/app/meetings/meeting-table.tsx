"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Empty, labelClass, statusClass } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import type { MeetingRow } from "@/lib/meetings/store";
import { matches, picked } from "./filter";
import { Filters } from "./filters";
import { KIND_LABEL, length, shown } from "./shared";

const FULL = { day: "numeric", month: "short", year: "numeric" } as const;
/** What a meeting is waiting for. */
const NEXT: Record<MeetingRow["next"], string> = {
  "": "",
  transcribing: "Writing the transcript",
  transcript: "No transcript yet",
  names: "Name the voices",
  writing: "Writing the summary",
  summary: "Ready for a summary",
};
const SHOWN = 10;

export type Row = Pick<MeetingRow, "id" | "title" | "kind" | "day" | "seconds" | "next" | "people"> & {
  /** The person of a 1:1; "" for other kinds. */
  withName: string;
};

/**
 * The meetings as a table, filtered by kind and by people (see Filters). The whole row is the link.
 * Only the first ten rows show; the rest sit behind a button.
 */
export function MeetingTable({ rows, members = [] }: { rows: Row[]; members?: { id: number; name: string }[] }) {
  const filter = picked(rows, useSearchParams());
  const filtered = rows.filter((r) => matches(r, filter));
  const [more, setMore] = useState(false);
  const listed = more ? filtered : filtered.slice(0, SHOWN);
  const timed = listed.some((m) => m.seconds > 0);
  const waiting = listed.some((m) => m.next !== "");
  const heads = ["Name", "Kind", "Date", ...(timed ? ["Length"] : []), ...(waiting ? ["What is next"] : [])];

  return (
    <div>
      <Filters rows={rows} members={members} />
      {filtered.length === 0 ? (
        <Empty title="No meetings" />
      ) : (
        <>
          <div className="overflow-x-auto rounded-[10px] border border-line bg-panel shadow-card">
            <table className="w-full min-w-[40rem] border-collapse text-start">
              <thead className={labelClass}>
                <tr className="border-b border-line">
                  {heads.map((h) => (
                    <th key={h} scope="col" className="px-4 py-2 text-start">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {listed.map((m) => (
                  <tr key={m.id} className="relative">
                    <td className="min-w-0 px-4 py-3 font-medium [overflow-wrap:anywhere]">
                      <Link
                        href={`/meetings/${m.id}`}
                        className="underline-offset-2 after:absolute after:inset-0 hover:underline"
                      >
                        <bdi>{shown(m.title)}</bdi>
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-dim">
                      {m.kind === "oneonone" && m.withName ? <bdi>{`1:1 · ${m.withName}`}</bdi> : KIND_LABEL[m.kind]}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDay(m.day, FULL)}</td>
                    {timed && (
                      <td className="whitespace-nowrap px-4 py-3 text-dim">{m.seconds ? length(m.seconds) : ""}</td>
                    )}
                    {waiting && (
                      <td className="px-4 py-3">
                        {NEXT[m.next] && (
                          <span className={`${statusClass} bg-brand/10 text-brand`}>{NEXT[m.next]}</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length > SHOWN && (
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              className="mt-3 min-h-9 rounded-lg px-3 text-sm font-medium text-brand hover:underline"
            >
              {more ? "Show fewer" : `${filtered.length - SHOWN} earlier`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
