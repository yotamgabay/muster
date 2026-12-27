"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { formatDay } from "@/lib/dates";
import type { MeetingRow } from "@/lib/meetings/store";
import { MEETING_KINDS, type MeetingKind } from "@/lib/types";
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

export type Row = Pick<MeetingRow, "id" | "title" | "kind" | "day" | "seconds" | "next">;

/**
 * The meetings as a table, with a tab per kind (?kind=) when there is more than one. The whole row is the link.
 * Only the first ten rows show; the rest sit behind a button.
 */
export function MeetingTable({ rows }: { rows: Row[] }) {
  const params = useSearchParams();
  const kinds = MEETING_KINDS.filter((k) => rows.some((r) => r.kind === k));
  // An unknown kind, or one with no meetings, means All.
  const kind = kinds.find((k) => k === params.get("kind")) ?? null;
  const filtered = kind ? rows.filter((r) => r.kind === kind) : rows;
  const [more, setMore] = useState(false);

  const choose = (k: MeetingKind | null) => {
    const url = new URL(window.location.href);
    if (k) url.searchParams.set("kind", k);
    else url.searchParams.delete("kind");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  };

  return (
    <div>
      {kinds.length > 1 && (
        <fieldset
          aria-label="Kind"
          className="mx-0 mt-0 mb-4 flex min-w-0 gap-1 overflow-x-auto border-b border-line p-0"
        >
          {[null, ...kinds].map((k) => {
            const on = k === kind;
            return (
              <button
                key={k ?? "all"}
                type="button"
                aria-pressed={on}
                onClick={() => choose(k)}
                className={`-outline-offset-2 min-h-11 shrink-0 border-b-2 px-3 ${on ? "border-brand font-medium text-brand" : "border-transparent text-dim hover:text-ink"}`}
              >
                {k ? KIND_LABEL[k] : "All"}
              </button>
            );
          })}
        </fieldset>
      )}
      <div className="overflow-x-auto rounded-[10px] border border-line bg-panel shadow-card">
        <table className="w-full min-w-[40rem] border-collapse text-start">
          <thead>
            <tr className="border-b border-line text-sm text-dim">
              {["Name", "Kind", "Date", "Length", "What is next"].map((h) => (
                <th key={h} scope="col" className="px-4 py-2 text-start font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {(more ? filtered : filtered.slice(0, SHOWN)).map((m) => (
              <tr key={m.id} className="relative">
                <td className="min-w-0 px-4 py-3 font-medium [overflow-wrap:anywhere]">
                  <Link
                    href={`/meetings/${m.id}`}
                    className="underline-offset-2 after:absolute after:inset-0 hover:underline"
                  >
                    <bdi>{shown(m.title)}</bdi>
                  </Link>
                </td>
                <td className="px-4 py-3 text-dim">{KIND_LABEL[m.kind]}</td>
                <td className="whitespace-nowrap px-4 py-3">{formatDay(m.day, FULL)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-dim">{m.seconds ? length(m.seconds) : ""}</td>
                <td className="px-4 py-3">
                  {NEXT[m.next] && <span className="rounded-sm bg-warn-soft px-2 leading-[1.6]">{NEXT[m.next]}</span>}
                </td>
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
    </div>
  );
}
