/**
 * The heads-up rules: what the data says is worth a word from the monkey helper today. Pure: the snapshot and the
 * meeting data in, items out. Never names a person, a login, a pull request title, a meeting title or a load.
 */
import { inDays, plural, waitingForReview } from "./brief";
import { addDays, formatDay, toDay } from "./dates";
import { type HeadsUp, KIND_ORDER } from "./headsup";
import type { OpenPoint } from "./meetings/store";
import { issueFlows, isWorkingDay, workingDaysBetween } from "./metrics";
import type { Recording, Snapshot } from "./types";

export interface HeadsUpSources {
  /** Recordings of the last two weeks; `sounding` is whether sound came in lately. */
  recordings: { meetingId: number; day: string; state: Recording["state"]; sounding: boolean }[];
  /** Open tasks from meetings, newest meeting first. */
  todos: OpenPoint[];
}

/** Every item the rules give today, most urgent first. Ids start with `prefix`, the data set's name. */
export function candidates(s: Snapshot, src: HeadsUpSources, now: Date, prefix: string): HeadsUp[] {
  const day = toDay(now);
  const items = [
    ...review(s, now, prefix),
    ...blocked(s, now, prefix),
    ...retro(s, src.todos, day, now, prefix),
    ...unowned(s, src.todos, day, now, prefix),
    ...failed(s, src.recordings, day, now, prefix),
  ];
  return items.sort((a, b) => b.level - a.level || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

/** Working days from the start of a meeting's day to now: how long something has been so. */
const sinceDay = (s: Snapshot, day: string, now: Date) =>
  inDays(workingDaysBetween(s, null, `${day}T00:00:00`, now.toISOString()));

/** A pull request waiting for a reviewer for at least one working day. Two from three working days. */
function review(s: Snapshot, now: Date, prefix: string): HeadsUp[] {
  return waitingForReview(s, now).map(({ pull, days }) => ({
    id: `${prefix}review:${pull.id}`,
    kind: "review",
    level: days >= 3 ? 2 : 1,
    text: `Pull request ${pull.repo.split("/").pop() ?? pull.repo}#${pull.number} has waited ${inDays(days)} for a review.`,
    action: "Open pull request",
    href: pull.url,
    shownOn: ["/"],
    stamp: pull.createdAt,
    ref: `#${pull.number}`,
  }));
}

/** A ticket blocked for two working days with no update since. The clock restarts at each update. */
function blocked(s: Snapshot, now: Date, prefix: string): HeadsUp[] {
  const out: HeadsUp[] = [];
  for (const f of issueFlows(s, now)) {
    if (!f.blockedSince) continue;
    const updated = f.issue.updatedAt ?? null;
    const since = updated && Date.parse(updated) > Date.parse(f.blockedSince) ? updated : f.blockedSince;
    const days = workingDaysBetween(s, null, since, now.toISOString());
    if (days < 2) continue;
    out.push({
      id: `${prefix}blocked:${f.issue.key}`,
      kind: "blocked",
      level: days >= 5 ? 2 : 1,
      text: `${f.issue.key} is blocked, with no update for ${inDays(days)}.`,
      action: "Open ticket",
      href: f.issue.url,
      shownOn: ["/", "/standup", "/team", ...(f.memberId === null ? [] : [`/people/${f.memberId}`])],
      stamp: since,
      ref: f.issue.key,
    });
  }
  return out;
}

/** The first team working day on or after the next planning: the soonest future sprint, else the active one's end. */
function planningDay(s: Snapshot, day: string): string | null {
  const soonest = s.sprints
    .filter((x) => x.state === "future" && x.startAt && toDay(new Date(x.startAt)) > day)
    .sort((a, b) => Date.parse(a.startAt ?? "") - Date.parse(b.startAt ?? ""))[0];
  const active = s.sprints.find((x) => x.state === "active" && x.endAt);
  const from = soonest?.startAt
    ? toDay(new Date(soonest.startAt))
    : active?.endAt
      ? toDay(new Date(active.endAt))
      : null;
  if (!from) return null;
  let d = from;
  for (let i = 0; i < 14 && !isWorkingDay(s, null, d); i++) d = addDays(d, 1);
  return d;
}

/** Open retro tasks, on the team working day just before planning. */
function retro(s: Snapshot, todos: OpenPoint[], day: string, now: Date, prefix: string): HeadsUp[] {
  const planning = planningDay(s, day);
  // The newest retro only: the count and the link to it must agree.
  const [newest] = todos.filter((t) => t.meetingKind === "retro");
  if (!planning || !newest) return [];
  let before = addDays(planning, -1);
  for (let i = 0; i < 14 && !isWorkingDay(s, null, before); i++) before = addDays(before, -1);
  if (before !== day) return [];
  const open = todos.filter((t) => t.meetingKind === "retro" && t.meetingId === newest.meetingId);
  return [
    {
      id: `${prefix}retro:${planning}`,
      kind: "retro",
      level: 2,
      text: `The retro of ${formatDay(newest.day)} has had ${plural(open.length, "task")} open for ${sinceDay(s, newest.day, now)}.`,
      action: "Open retro",
      href: `/meetings/${newest.meetingId}`,
      shownOn: ["/meetings", `/meetings/${newest.meetingId}`],
      stamp: `${newest.meetingId}:${open.length}`,
      ref: "",
    },
  ];
}

/** Meetings of the last two weeks with open tasks that have no owner at all. One item per meeting. */
function unowned(s: Snapshot, todos: OpenPoint[], day: string, now: Date, prefix: string): HeadsUp[] {
  const since = addDays(day, -14);
  const byMeeting = new Map<number, { day: string; n: number }>();
  for (const t of todos) {
    if (t.who !== "" || t.day < since || t.day > day) continue;
    const m = byMeeting.get(t.meetingId);
    if (m) m.n++;
    else byMeeting.set(t.meetingId, { day: t.day, n: 1 });
  }
  return [...byMeeting].map(([meetingId, { day: at, n }]) => ({
    id: `${prefix}unowned:${meetingId}`,
    kind: "unowned",
    level: 1,
    text: `The meeting of ${formatDay(at)} has had ${plural(n, "task")} nobody owns for ${sinceDay(s, at, now)}.`,
    action: "Open meeting",
    href: `/meetings/${meetingId}`,
    shownOn: ["/meetings", `/meetings/${meetingId}`],
    stamp: String(n),
    ref: "",
  }));
}

/** A transcript that failed, or a recording that was left unfinished, in the last two weeks. */
function failed(
  s: Snapshot,
  recordings: HeadsUpSources["recordings"],
  day: string,
  now: Date,
  prefix: string,
): HeadsUp[] {
  const since = addDays(day, -14);
  return recordings.flatMap((r) => {
    if (r.day < since) return [];
    const at = formatDay(r.day);
    let text: string;
    if (r.state === "failed") text = `The transcript of the ${at} meeting failed ${sinceDay(s, r.day, now)} ago.`;
    else if (r.state === "recording" && !r.sounding)
      text = `The recording of ${at} has been unfinished for ${sinceDay(s, r.day, now)}.`;
    else return [];
    return [
      {
        id: `${prefix}failed:${r.meetingId}`,
        kind: "failed",
        level: 2,
        text,
        action: "Open meeting",
        href: `/meetings/${r.meetingId}`,
        shownOn: [`/meetings/${r.meetingId}`],
        stamp: r.state,
        ref: "",
      },
    ];
  });
}
