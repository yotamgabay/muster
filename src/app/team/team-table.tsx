"use client";
import Link from "next/link";
import { useState } from "react";
import { Bar } from "@/components/charts";
import { Dialog } from "@/components/dialog";
import { SourceMark } from "@/components/source";
import { Chip, Figure, Initials, labelClass, PresenceTag } from "@/components/ui";
import { plural } from "@/lib/brief";
import { formatDays } from "@/lib/dates";
import type { PresenceStatus } from "@/lib/types";

export type TeamRowView = {
  id: number;
  name: string;
  role: string;
  status: PresenceStatus | null;
  /** Null when Jira is not linked, so nothing can be said about work in progress. */
  doing: { key: string; summary: string }[] | null;
  usual: string;
  /** The usual ticket time in days: null when there are no finished tickets to show. */
  days?: number | null;
  /** Finished tickets behind `days`, set only when under 5. */
  few?: number | null;
  notes: number;
};

const shortUsual = (usual: string) => usual.replace(/^A ticket usually takes /, "");

/** One row per person. Clicking a row or a name opens their summary in a drawer. */
/** `showToday` is off on a day off with nobody marked, so no column says "Not marked". */
export function TeamTable({
  rows,
  hasWork,
  showToday = true,
}: {
  rows: TeamRowView[];
  hasWork: boolean;
  showToday?: boolean;
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const shown = rows.find((r) => r.id === openId);
  const noted = rows.some((r) => r.notes > 0);
  // The usual-time bars share one scale: the longest usual time fills its bar.
  const most = Math.max(0, ...rows.flatMap((r) => (typeof r.days === "number" ? [r.days] : [])));
  return (
    <>
      <div className="min-w-0 overflow-x-auto rounded-[10px] border border-line bg-panel shadow-card">
        <table className={`w-full whitespace-nowrap text-left ${hasWork ? "min-w-[56rem]" : "min-w-[36rem]"}`}>
          <thead className={`border-b border-line ${labelClass}`}>
            <tr>
              <th className="px-4 py-3 sm:px-5">Person</th>
              <th className="px-4 py-3">Role</th>
              {showToday && <th className="px-4 py-3">Today</th>}
              {hasWork && (
                <th className="whitespace-nowrap px-4 py-3">
                  Doing
                  <SourceMark from="jira" />
                </th>
              )}
              {hasWork && (
                <th className="whitespace-nowrap px-4 py-3">
                  Usual ticket time
                  <SourceMark from="jira" />
                </th>
              )}
              {noted && <th className="px-4 py-3">1:1 notes</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.id} onClick={() => setOpenId(r.id)} className="cursor-pointer align-middle hover:bg-ground">
                <td className="px-4 py-3 sm:px-5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenId(r.id);
                    }}
                    className="flex min-w-0 items-center gap-3 text-left font-medium hover:underline"
                  >
                    <Initials name={r.name} />
                    <bdi className="block max-w-[12rem] truncate" title={r.name}>
                      {r.name}
                    </bdi>
                  </button>
                </td>
                <td className="px-4 py-3 text-dim">
                  <span className="block max-w-[11rem] truncate" title={r.role}>
                    {r.role}
                  </span>
                </td>
                {showToday && (
                  <td className="px-4 py-3">
                    <PresenceTag status={r.status} />
                  </td>
                )}
                {hasWork && (
                  <td className="w-full max-w-0 px-4 py-3">
                    {r.doing === null ? (
                      <span className="block truncate text-dim">Jira not linked</span>
                    ) : (
                      <span className="block truncate">{r.doing[0]?.summary ?? "Nothing in progress"}</span>
                    )}
                  </td>
                )}
                {hasWork && (
                  <td className="px-4 py-3 text-sm">
                    {r.days === null ? (
                      <span title={r.usual}>–</span>
                    ) : (
                      <span className="flex items-center gap-3 tabular-nums">
                        <span className="w-44">{shortUsual(r.usual)}</span>
                        {typeof r.days === "number" && (
                          <Bar
                            className="h-1.5 w-24"
                            max={most}
                            label={shortUsual(r.usual)}
                            segments={[{ value: r.days, color: "bg-brand", title: shortUsual(r.usual) }]}
                          />
                        )}
                      </span>
                    )}
                  </td>
                )}
                {noted && (
                  <td className="px-4 py-3 text-sm">{r.notes ? <Chip>{plural(r.notes, "note")}</Chip> : ""}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Dialog open={shown !== undefined} onClose={() => setOpenId(null)} title={shown?.name ?? ""} variant="drawer">
        {shown && <PersonSummary row={shown} hasWork={hasWork} showToday={showToday} />}
      </Dialog>
    </>
  );
}

export function PersonSummary({
  row,
  hasWork,
  showToday = true,
}: {
  row: TeamRowView;
  hasWork: boolean;
  showToday?: boolean;
}) {
  return (
    <div className="grid gap-5">
      <div className="flex min-w-0 items-center gap-3">
        <Initials name={row.name} />
        <p className="min-w-0 break-words text-sm text-dim">{row.role || "No role set"}</p>
      </div>
      {showToday && (
        <div className="text-sm">
          <PresenceTag status={row.status} />
        </div>
      )}
      {hasWork && (
        <section>
          <h3 className={`mb-2 ${labelClass}`}>
            In progress
            <SourceMark from="jira" />
          </h3>
          {row.doing === null ? (
            <p className="text-dim">Jira not linked</p>
          ) : row.doing.length ? (
            <ul className="divide-y divide-line">
              {row.doing.map((d) => (
                <li key={d.key} className="break-words py-2">
                  {d.summary}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-dim">Nothing in progress</p>
          )}
        </section>
      )}
      {hasWork && (
        <div className="grid gap-2" title={typeof row.days === "number" ? undefined : row.usual || undefined}>
          <Figure
            value={typeof row.days === "number" ? formatDays(row.days) : "–"}
            label={
              <>
                Usual ticket time
                <SourceMark from="jira" />
              </>
            }
          />
          {row.few ? (
            <p>
              <Chip title={`Only ${row.few}, too few to judge`}>Too few</Chip>
            </p>
          ) : null}
        </div>
      )}
      {row.notes > 0 && (
        <p className="text-sm">
          <Chip>{plural(row.notes, "note")} for 1:1</Chip>
        </p>
      )}
      <Link href={`/people/${row.id}`} className="font-medium underline underline-offset-2">
        Open their page
      </Link>
    </div>
  );
}
