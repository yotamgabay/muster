/** The rows of the Knowledge screen. Live data only: sample data never listens and proposes nothing. */

import { type BrainNote, listApproved, listCards, listRuns, meetingInfo, shownSpeaker } from "../brain/store";
import { listNotes, listSaved } from "./store";

export type Row = {
  /** b{brain note}, r{meeting of a failed run}, k{kept note}. */
  key: string;
  id: number;
  type: "proposed" | "failed" | "run" | "note" | "kept";
  title: string;
  /** The meeting's title, a failed run's message, or null for a note heard while listening. */
  sub: string | null;
  /** The speaker, null when unknown. */
  who: string | null;
  /** "" draws no quote box. */
  quote: string;
  at: number | null;
  /** Title of the meeting the note comes from, "" when none. */
  meeting: string;
  /** The moment in the meeting, null when there is no meeting to open. */
  href: string | null;
  day: string;
  /** Text of the note a proposed one replaces, "" when none. */
  old: string;
  /** Why a push or a run failed, "" otherwise. */
  error: string;
};

const moment = (meetingId: number, line: number | null) => `/meetings/${meetingId}${line === null ? "" : `#l${line}`}`;

/** Proposed notes, then failed pushes, then failed runs, then approved and kept notes together, newest day first. */
export function knowledgeRows(): Row[] {
  const meetings = new Map<number, ReturnType<typeof meetingInfo>>();
  const info = (id: number) => {
    if (!meetings.has(id)) meetings.set(id, meetingInfo("live", id));
    return meetings.get(id) ?? null;
  };
  const brainRow = (n: BrainNote, type: Row["type"], who: string, old = "", error = ""): Row => ({
    key: `b${n.id}`,
    id: n.id,
    type,
    title: n.text,
    sub: n.meeting,
    who: who || null,
    quote: n.quote,
    at: n.at,
    meeting: n.meeting,
    // A deleted meeting's id can be given to a new one, so the day has to match too.
    href: info(n.meetingId)?.day === n.day ? moment(n.meetingId, n.line) : null,
    day: n.day,
    old,
    error,
  });

  const approved = listApproved("live");
  const failed = (n: BrainNote) => !!n.error && !n.pushedAt;
  const approvedRow = (n: BrainNote, type: Row["type"]) =>
    brainRow(n, type, shownSpeaker("live", n), "", type === "failed" ? n.error : "");

  const runs = listRuns("live").map(
    (r): Row => ({
      key: `r${r.meetingId}`,
      id: r.meetingId,
      type: "run",
      title: r.title,
      sub: r.message,
      who: null,
      quote: "",
      at: null,
      meeting: r.title,
      href: null,
      day: info(r.meetingId)?.day ?? "",
      old: "",
      error: r.message,
    }),
  );

  const saved = new Map(listSaved().map((p) => [p.noteId, p]));
  const kept = listNotes().flatMap((n): Row[] => {
    const found = saved.get(n.id);
    const p = found?.text === n.text ? found : undefined;
    if (p?.kind === "oneonone") return [];
    const row = { key: `k${n.id}`, id: n.id, type: "kept" as const, day: n.day, old: "", error: "" };
    if (!p)
      return [{ ...row, title: n.topic, sub: null, who: null, quote: n.text, at: null, meeting: "", href: null }];
    const line = p.quote === null ? null : p.line;
    const who = line === null ? "" : shownSpeaker("live", { speaker: null, line, at: p.at, meetingId: p.meetingId });
    return [
      {
        ...row,
        title: n.text,
        sub: p.title,
        who: who || null,
        quote: p.quote ?? "",
        at: p.at,
        meeting: p.title,
        href: moment(p.meetingId, line),
      },
    ];
  });

  return [
    ...listCards("live").map((c) => brainRow(c, "proposed", c.who, c.old)),
    ...approved.filter(failed).map((n) => approvedRow(n, "failed")),
    ...runs,
    ...[...approved.filter((n) => !failed(n)).map((n) => approvedRow(n, "note")), ...kept].sort((a, b) =>
      b.day.localeCompare(a.day),
    ),
  ];
}
