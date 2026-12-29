/**
 * Ask Shlomi: a small question, checked, and answered from the data Troop already has. Pure: no database, no store,
 * and the clock only comes in as `now`. Numbers are never invented, and people are never ranked or scored.
 */
import { plural } from "./brief";
import { addDays, dayRange, fromDay, isDay, toDay } from "./dates";
import { assigneeOf, bucketOf, isMe, leadOf } from "./meetings/mine";
import { memberName } from "./member-name";
import {
  countStatuses,
  issueFlows,
  isUnderWay,
  isWorkingDay,
  jiraDays,
  loginKey,
  sizing,
  statusOn,
  usualDays,
  workingDaysBetween,
} from "./metrics";
import { reviewFigures, teamFigures } from "./reviews";
import type {
  Issue,
  Meeting,
  MeetingKind,
  MeetingPoint,
  Member,
  PresenceStatus,
  PullActivity,
  PullRequest,
  ReviewFigures,
  ReviewTotals,
  Snapshot,
  Transition,
  Voice,
} from "./types";
import { PRESENCE } from "./types";

export const WHATS = ["tickets", "pulls", "reviews", "presence", "meetings", "tasks"] as const;
export type What = (typeof WHATS)[number];
export const STATES = ["finished", "inProgress", "blocked"] as const;
export type State = (typeof STATES)[number];
export const VIEWS = ["list", "sideBySide", "timeline", "chart"] as const;
export type View = (typeof VIEWS)[number];

/** The states each subject can be filtered by. */
export const STATES_FOR: Record<What, readonly State[]> = {
  tickets: STATES,
  pulls: ["finished", "inProgress"],
  tasks: ["finished", "inProgress"],
  presence: [],
  meetings: [],
  reviews: [],
};
/** The views each subject can be shown in. */
export const VIEWS_FOR: Record<What, readonly View[]> = {
  tickets: VIEWS,
  pulls: VIEWS,
  presence: VIEWS,
  tasks: VIEWS,
  meetings: ["list", "timeline"],
  reviews: ["list", "sideBySide", "chart"],
};
/** The subjects that can ask for work with no update for some working days. */
const QUIET_FOR: readonly What[] = ["tickets", "pulls"];
const MAX_PERIOD_DAYS = 366;
const MAX_QUIET_DAYS = 365;
const TOP_KEYS: readonly string[] = ["who", "what", "period", "states", "quietDays", "view"];

export interface Query {
  /** "team" = every active member, and work nobody owns. Otherwise the chosen active members only. */
  who: "team" | number[];
  what: What;
  /** Inclusive local days. */
  period: { start: string; end: string };
  /** Empty = every state the subject has. */
  states: State[];
  /** Only unfinished work with no update for at least this many working days. null = no filter. */
  quietDays: number | null;
  view: View;
}

export type ParseResult = { ok: true; query: Query } | { ok: false; error: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === "string" && (list as readonly string[]).includes(v);
const unknownKey = (obj: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(obj).find((k) => !allowed.includes(k));

/** Checks a question from a form or a saved file. Never throws: a bad question gets an error message. */
export function parseQuery(input: unknown, members: Member[]): ParseResult {
  const fail = (error: string): ParseResult => ({ ok: false, error });
  if (!isObject(input)) return fail("The question must be an object.");
  const extra = unknownKey(input, TOP_KEYS);
  if (extra !== undefined) return fail(`Unknown field "${extra}".`);

  const { what, period, who: rawWho, states: rawStates, quietDays: rawQuiet, view: rawView } = input;
  if (!isOneOf(WHATS, what)) return fail("Ask about tickets, pulls, reviews, presence, meetings or tasks.");

  if (!isObject(period)) return fail("The period needs a start and an end.");
  const periodExtra = unknownKey(period, ["start", "end"]);
  if (periodExtra !== undefined) return fail(`Unknown field "${periodExtra}" in the period.`);
  const { start, end } = period;
  if (!isDay(start) || !isDay(end)) return fail("The period start and end must be days, as YYYY-MM-DD.");
  if (start < "1970-01-01" || end > "2999-12-31") return fail("The period must be between 1970 and 2999.");
  if (start > end) return fail("The period starts after it ends.");
  const days = Math.round((fromDay(end).getTime() - fromDay(start).getTime()) / 864e5) + 1;
  if (days > MAX_PERIOD_DAYS) return fail("The period is longer than 366 days.");

  const activeIds = new Set(members.filter((m) => m.active).map((m) => m.id));
  let who: Query["who"] = "team";
  if (rawWho !== undefined && rawWho !== "team") {
    if (!Array.isArray(rawWho) || rawWho.length === 0) return fail("Choose the team or one or more people.");
    if (!rawWho.every((id) => typeof id === "number" && activeIds.has(id))) {
      return fail("Choose only active team members.");
    }
    who = [...new Set<number>(rawWho)];
  }

  const allowedStates = STATES_FOR[what];
  let states: State[] = [];
  if (rawStates !== undefined) {
    if (!Array.isArray(rawStates)) return fail("States must be a list.");
    for (const st of rawStates) {
      if (!isOneOf(STATES, st)) return fail("Unknown state.");
      if (!allowedStates.includes(st)) return fail(`${what} cannot be filtered by ${st}.`);
    }
    states = [...new Set<State>(rawStates)];
  }

  let quietDays: number | null = null;
  if (rawQuiet !== undefined && rawQuiet !== null) {
    if (!QUIET_FOR.includes(what)) return fail(`${what} cannot use quietDays.`);
    if (typeof rawQuiet !== "number" || !Number.isInteger(rawQuiet) || rawQuiet < 1 || rawQuiet > MAX_QUIET_DAYS) {
      return fail("quietDays must be a whole number of days from 1 to 365.");
    }
    if (states.includes("finished")) return fail("quietDays cannot be combined with finished.");
    quietDays = rawQuiet;
  }

  let view: View = "list";
  if (rawView !== undefined) {
    if (!isOneOf(VIEWS, rawView)) return fail("Unknown view.");
    if (!VIEWS_FOR[what].includes(rawView)) return fail(`${what} cannot be shown as ${rawView}.`);
    view = rawView;
  }

  return { ok: true, query: { who, what, period: { start, end }, states, quietDays, view } };
}

/** What Troop holds beyond the snapshot: pull request review activity, meetings, their voices and to-do points. */
export interface AnswerData {
  snapshot: Snapshot;
  activity: PullActivity[];
  meetings: Meeting[];
  voices: Voice[];
  points: MeetingPoint[];
  /** Own data and GitHub is not connected. */
  githubOff?: boolean;
}

interface Base {
  memberId: number | null;
  day: string | null;
}
export interface TicketItem extends Base {
  kind: "ticket";
  key: string;
  title: string;
  url: string;
  status: string;
  state: State;
  /** Working days since the last update. Only with quietDays. */
  quiet?: number;
  /** When Jira last changed the ticket. null for data synced before it was kept. */
  updated?: string | null;
  /** The linked pull request, when there is one. */
  pull?: { title: string; url: string };
  /** What the ticket is worth: its estimate, or how long such work usually takes. */
  effort?: string;
  /** Whole working days in the state: from start to finish, or to now. null when the start is unknown. */
  days?: number | null;
  /** Whole working days from the start of development to finish, or to now, blocked time included. Sorting uses it. */
  worked: number | null;
  /** The day development started. null when Jira did not say. Sorting by oldest uses it. */
  started: string | null;
}
export interface PullItem extends Base {
  kind: "pull";
  id: string;
  title: string;
  url: string;
  state: State;
  /** Working days since the last activity. Only with quietDays. */
  quiet?: number;
  /** Whole working days from creation to merge, or to now. */
  days?: number | null;
  /** Whole working days from creation to merge, or to now. Sorting uses it. Same as days. */
  worked: number | null;
  /** The day the pull request was created. */
  started: string | null;
  /** The Jira key the pull request names, if any. Rows join it to the ticket with that key. */
  issueKey?: string | null;
}
export interface PresenceItem extends Base {
  kind: "presence";
  status: PresenceStatus;
}
export interface TaskItem extends Base {
  kind: "task";
  pointId: number;
  meetingId: number;
  title: string;
  text: string;
  done: boolean;
  who: string;
}
export interface MeetingItem extends Base {
  kind: "meeting";
  meetingId: number;
  title: string;
  meetingKind: MeetingKind;
  tasks: TaskItem[];
}
export type Item = TicketItem | PullItem | PresenceItem | TaskItem | MeetingItem;

export interface Group {
  memberId: number | null;
  name: string;
  /** Items per state (presence: per status and unmarked). null when the figures cannot be trusted. */
  counts: Record<string, number> | null;
}

export type NoteCode =
  | "noData"
  | "notConnected"
  | "partialHistory"
  | "currentOnly"
  | "notLinked"
  | "unknownUpdate"
  | "noDate"
  | "partialActivity"
  | "byMeetingDay"
  | "activityOnly";
export interface Note {
  code: NoteCode;
  memberIds?: number[];
  count?: number;
  /** partialHistory: the first day Troop has kept for this kind of work. */
  since?: string;
}

export interface Answer {
  query: Query;
  items: Item[];
  groups: Group[];
  reviews: { rows: ReviewFigures[]; total: ReviewTotals } | null;
  notes: Note[];
}

/** The latest transition time per ticket key, indexed once. */
function latestMoves(transitions: Transition[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of transitions) {
    const at = Date.parse(t.at);
    const prev = out.get(t.issueKey);
    if (prev === undefined || at > prev) out.set(t.issueKey, at);
  }
  return out;
}

/** Whole working days from a start to an end, or null when the start is missing or unreadable. */
function daysFrom(s: Snapshot, start: string | null | undefined, end: string): number | null {
  if (!start || !Number.isFinite(Date.parse(start))) return null;
  return Math.floor(workingDaysBetween(s, null, start, end));
}

/** The local day of a time, or null when it is missing or unreadable. */
function dayOfIso(at: string | null | undefined): string | null {
  return at && Number.isFinite(Date.parse(at)) ? toDay(new Date(at)) : null;
}

/** Latest of the ticket's update and its moves. null when Jira never said when it last changed. */
function ticketLast(issue: Issue, moves: Map<string, number>): number | null {
  if (!issue.updatedAt) return null;
  const at = Date.parse(issue.updatedAt);
  if (!Number.isFinite(at)) return null;
  return Math.max(at, moves.get(issue.key) ?? at);
}

/**
 * Latest of the pull request's creation, ready time, review requests, reviews, comments, commits and their checks.
 * The creation time is always there, so this always has a time.
 */
function activityLast(p: PullRequest, a: PullActivity): number {
  let last = Number.NEGATIVE_INFINITY;
  const see = (t: string | null | undefined) => {
    const at = t ? Date.parse(t) : Number.NaN;
    if (Number.isFinite(at) && at > last) last = at;
  };
  see(p.createdAt);
  see(a.readyAt);
  for (const r of a.requests) {
    see(r.at);
    see(r.removedAt);
  }
  for (const r of a.reviews) see(r.at);
  for (const c of a.comments) see(c.at);
  for (const c of a.commits) {
    see(c.at);
    see(c.checkedAt);
  }
  return last;
}

/** Answers a checked question. `now` is the only clock; pass the same instant to every call that must agree. */
export function answer(query: Query, data: AnswerData, now: Date): Answer {
  const s = data.snapshot;
  const members = s.members;
  const today = toDay(now);
  const nowIso = now.toISOString();
  const { start, end } = query.period;
  const inPeriod = (day: string) => day >= start && day <= end;
  const current = start <= today && today <= end;

  const teamWide = query.who === "team";
  const picked = new Set<number>(query.who === "team" ? [] : query.who);
  const activeIds = new Set(members.filter((m) => m.active).map((m) => m.id));
  const nameOf = new Map(members.map((m) => [m.id, memberName(m, members)] as const));
  const wanted = (id: number | null): boolean =>
    teamWide ? id === null || activeIds.has(id) : id !== null && picked.has(id);
  const chosen = members
    .filter((m) => (teamWide ? m.active : picked.has(m.id)))
    .sort((a, b) => a.name.localeCompare(b.name));

  const applicable = STATES_FOR[query.what];
  const effective: readonly State[] =
    query.states.length > 0
      ? query.states
      : query.quietDays !== null
        ? applicable.filter((st) => st !== "finished")
        : applicable;
  // Troop only knows where open tickets and pulls stand now. Outside the current period, only finished ones are known.
  const known: readonly State[] =
    current || query.what === "tasks" ? effective : effective.filter((st) => st === "finished");
  const wantState = (st: State) => known.includes(st);

  const notes: Note[] = [];
  const items: Item[] = [];
  const tallied = query.what === "tickets" || query.what === "pulls" || query.what === "tasks";
  const githubStart = addDays(
    today,
    1 - Math.min(s.settings.historyDays, s.settings.githubSyncedDays ?? s.settings.historyDays),
  );
  const empty =
    (query.what === "tickets" && s.issues.length === 0) ||
    (query.what === "pulls" && s.pulls.length === 0) ||
    ((query.what === "meetings" || query.what === "tasks") && data.meetings.length === 0) ||
    (query.what === "reviews" && data.activity.length === 0);
  if (empty) {
    const off = data.githubOff && (query.what === "pulls" || query.what === "reviews");
    notes.push({ code: off ? "notConnected" : "noData" });
  }

  // Meetings and tasks: indexed once.
  const voiceById = new Map(data.voices.map((v) => [v.id, v] as const));
  const todosOf = new Map<number, MeetingPoint[]>();
  for (const pt of data.points) {
    if (pt.kind !== "todo") continue;
    const list = todosOf.get(pt.meetingId);
    if (list) list.push(pt);
    else todosOf.set(pt.meetingId, [pt]);
  }
  // The lead's own claim decides first (see meetings/mine.ts). Otherwise a suggested voice's member is not confirmed
  // yet, so it owns nothing.
  const me = leadOf(s.settings.me, s.members);
  const assigneeOfTask = (pt: MeetingPoint) => {
    const voice = pt.voiceId === null ? undefined : voiceById.get(pt.voiceId);
    return assigneeOf(pt, voice && { memberId: voice.memberId, name: voice.name, suggested: !!voice.suggested });
  };
  const ownerOf = (pt: MeetingPoint): number | null => {
    if (me && bucketOf(pt, assigneeOfTask(pt), me) === "mine") return me.memberId;
    if (pt.mine === false && isMe(assigneeOfTask(pt), me)) return null;
    const voice = pt.voiceId === null ? undefined : voiceById.get(pt.voiceId);
    return pt.memberId ?? (voice && !voice.suggested ? voice.memberId : null);
  };
  const taskOf = (pt: MeetingPoint, meeting: Meeting, owner: number | null): TaskItem => {
    const voice = pt.voiceId === null ? undefined : voiceById.get(pt.voiceId);
    const member = owner === null ? undefined : nameOf.get(owner);
    const suggested = voice?.suggested
      ? (voice.memberId === null ? undefined : nameOf.get(voice.memberId)) || voice.name
      : "";
    const mine = !!me && bucketOf(pt, assigneeOfTask(pt), me) === "mine";
    const gaveBack = pt.mine === false && isMe(assigneeOfTask(pt), me);
    return {
      kind: "task",
      memberId: owner,
      day: meeting.day,
      pointId: pt.id,
      meetingId: meeting.id,
      title: meeting.title,
      text: pt.text,
      done: pt.done,
      who: mine
        ? (me?.name ?? "")
        : gaveBack
          ? ""
          : member || pt.owner || (suggested ? `${suggested}, not checked` : voice?.name || voice?.label || ""),
    };
  };

  let reviews: Answer["reviews"] = null;
  const presence = new Map<number, Record<string, number>>();

  if (query.what === "tickets") {
    const jiraStart = addDays(today, 1 - jiraDays(s.settings));
    if (start < jiraStart) notes.push({ code: "partialHistory", since: jiraStart });
    const jiraOwner = new Map(members.flatMap((m) => (m.jiraAccountId ? [[m.jiraAccountId, m.id] as const] : [])));
    const moves = latestMoves(s.transitions);
    let unknown = 0;
    const flows = issueFlows(s, now);
    const sz = sizing(s);
    const usual = usualDays(s, flows, today);
    const effortOf = (issue: Issue, state: State): string | null => {
      const size = sz.unit === "days" ? sz.of(issue) : null;
      if (size !== null) return `estimate ${Math.round(size * 10) / 10}d`;
      if (state === "finished") return null;
      const limit = usual(issue).usual;
      if (limit === null) return null;
      const days = Math.round(limit * 10) / 10;
      return days === 0 ? "usually less than a day" : `usually up to ${plural(days, "day")}`;
    };
    for (const f of flows) {
      const { issue } = f;
      let memberId: number | null = null;
      if (issue.assigneeId !== null) {
        const id = jiraOwner.get(issue.assigneeId);
        if (id === undefined) continue; // Not on the team.
        memberId = id;
      }
      if (!wanted(memberId)) continue;
      let state: State;
      let day: string | null;
      let days: number | null;
      if (f.doneAt) {
        state = "finished";
        day = toDay(new Date(f.doneAt));
        if (!inPeriod(day)) continue;
        days = daysFrom(s, f.devStartedAt, f.doneAt);
      } else if (f.blockedSince) {
        state = "blocked";
        day = toDay(new Date(f.blockedSince));
        days = daysFrom(s, f.blockedSince, nowIso);
      } else if (isUnderWay(f)) {
        state = "inProgress";
        day = f.devStartedAt ? toDay(new Date(f.devStartedAt)) : null;
        days = daysFrom(s, f.devStartedAt, nowIso);
      } else continue;
      if (!wantState(state)) continue;
      let quiet: number | null = null;
      if (query.quietDays !== null) {
        const last = ticketLast(issue, moves);
        if (last === null) {
          unknown++;
          continue;
        }
        quiet = workingDaysBetween(s, null, new Date(last).toISOString(), nowIso);
        if (quiet < query.quietDays) continue;
      }
      const effort = effortOf(issue, state);
      items.push({
        kind: "ticket",
        ...(effort === null ? {} : { effort }),
        memberId,
        day,
        days,
        worked: daysFrom(s, f.devStartedAt, f.doneAt ?? nowIso),
        started: dayOfIso(f.devStartedAt),
        key: issue.key,
        title: issue.summary,
        url: issue.url,
        status: issue.status,
        state,
        ...(quiet === null ? {} : { quiet }),
        updated: issue.updatedAt ?? null,
        ...(f.pull ? { pull: { title: f.pull.title, url: f.pull.url } } : {}),
      });
    }
    if (unknown > 0) notes.push({ code: "unknownUpdate", count: unknown });
  }

  if (query.what === "pulls") {
    if (start < githubStart) notes.push({ code: "partialHistory", since: githubStart });
    if (query.quietDays !== null) notes.push({ code: "activityOnly" });
    const authors = new Map(members.flatMap((m) => (m.githubLogin ? [[loginKey(m.githubLogin), m] as const] : [])));
    const activity = new Map(data.activity.map((a) => [a.pullId, a] as const));
    let unknown = 0;
    for (const p of s.pulls) {
      const author = authors.get(loginKey(p.author));
      if (!author || !wanted(author.id)) continue;
      let state: State;
      let day: string;
      let days: number | null;
      if (p.mergedAt) {
        state = "finished";
        day = toDay(new Date(p.mergedAt));
        if (!inPeriod(day)) continue;
        days = daysFrom(s, p.createdAt, p.mergedAt);
      } else if (!p.closedAt) {
        state = "inProgress";
        day = toDay(new Date(p.createdAt));
        days = daysFrom(s, p.createdAt, nowIso);
      } else continue; // Closed without merging.
      if (!wantState(state)) continue;
      let quiet: number | null = null;
      if (query.quietDays !== null) {
        const a = activity.get(p.id);
        const last = a ? activityLast(p, a) : null;
        if (last === null) {
          unknown++;
          continue;
        }
        quiet = workingDaysBetween(s, null, new Date(last).toISOString(), nowIso);
        if (quiet < query.quietDays) continue;
      }
      items.push({
        kind: "pull",
        memberId: author.id,
        day,
        days,
        worked: days,
        started: dayOfIso(p.createdAt),
        id: p.id,
        title: p.title,
        url: p.url,
        state,
        issueKey: p.issueKey ?? null,
        ...(quiet === null ? {} : { quiet }),
      });
    }
    if (unknown > 0) notes.push({ code: "unknownUpdate", count: unknown });
  }

  if (query.what === "reviews") {
    if (start < githubStart) notes.push({ code: "partialHistory", since: githubStart });
    if (data.activity.length > 0) {
      const rows = reviewFigures(s, data.activity, start, end).filter((r) => wanted(r.memberId));
      reviews = { rows, total: teamFigures(rows) };
      const withActivity = new Set(data.activity.map((a) => a.pullId));
      const missing = s.pulls.filter((p) => !withActivity.has(p.id)).length;
      if (missing > 0) notes.push({ code: "partialActivity", count: missing });
    }
  }

  if (query.what === "presence") {
    const working = dayRange(start, end).filter((d) => isWorkingDay(s, null, d));
    for (const m of chosen) {
      for (const day of working) {
        const status = statusOn(s, m.id, day);
        if (status) items.push({ kind: "presence", memberId: m.id, day, status });
      }
      const { counts, unmarked } = countStatuses(working, (day) => statusOn(s, m.id, day), today);
      presence.set(m.id, { ...counts, unmarked });
    }
  }

  if (query.what === "meetings") {
    const voicesOf = new Map<number, number[]>();
    for (const v of data.voices) {
      if (v.memberId === null || v.suggested) continue;
      const list = voicesOf.get(v.meetingId);
      if (list) list.push(v.memberId);
      else voicesOf.set(v.meetingId, [v.memberId]);
    }
    for (const meeting of data.meetings) {
      if (!inPeriod(meeting.day)) continue;
      const tasks = (todosOf.get(meeting.id) ?? []).flatMap((pt) => {
        const owner = ownerOf(pt);
        return wanted(owner) ? [taskOf(pt, meeting, owner)] : [];
      });
      const involved = (voicesOf.get(meeting.id) ?? []).some((id) => picked.has(id));
      if (!teamWide && !involved && tasks.length === 0) continue;
      items.push({
        kind: "meeting",
        memberId: null,
        day: meeting.day,
        meetingId: meeting.id,
        title: meeting.title,
        meetingKind: meeting.kind,
        tasks,
      });
    }
  }

  if (query.what === "tasks") {
    notes.push({ code: "byMeetingDay" });
    for (const meeting of data.meetings) {
      if (!inPeriod(meeting.day)) continue;
      for (const pt of todosOf.get(meeting.id) ?? []) {
        const owner = ownerOf(pt);
        if (!wanted(owner)) continue;
        const state: State = pt.done ? "finished" : "inProgress";
        if (!wantState(state)) continue;
        items.push(taskOf(pt, meeting, owner));
      }
    }
  }

  // Counts per person, from the items before any view drops some.
  const countKeys: string[] = query.what === "presence" ? [...PRESENCE, "unmarked"] : [...known];
  const zero = (): Record<string, number> => Object.fromEntries(countKeys.map((k) => [k, 0]));
  const tally = new Map<number | null, Record<string, number>>();
  if (tallied) {
    for (const i of items) {
      const st: State | null =
        i.kind === "ticket" || i.kind === "pull"
          ? i.state
          : i.kind === "task"
            ? i.done
              ? "finished"
              : "inProgress"
            : null;
      if (st === null) continue;
      const row = tally.get(i.memberId) ?? zero();
      row[st] = (row[st] ?? 0) + 1;
      tally.set(i.memberId, row);
    }
  }

  const needsLink = (m: Member): boolean => {
    if (query.what === "tickets") return !m.jiraAccountId;
    return (query.what === "pulls" || query.what === "reviews") && !m.githubLogin;
  };
  const countsFor = (m: Member): Record<string, number> | null => {
    if (query.what === "presence") return presence.get(m.id) ?? null;
    if (!tallied || empty || needsLink(m)) return null;
    return tally.get(m.id) ?? zero();
  };
  const groups: Group[] = chosen.map((m) => ({
    memberId: m.id,
    name: memberName(m, members),
    counts: countsFor(m),
  }));
  if (tallied && items.some((i) => i.memberId === null)) {
    groups.push({ memberId: null, name: "", counts: tally.get(null) ?? zero() });
  }
  if (query.what === "tickets" || query.what === "pulls" || query.what === "reviews") {
    const missing = chosen.filter(needsLink).map((m) => m.id);
    if (missing.length > 0) notes.push({ code: "notLinked", memberIds: missing });
  }
  if (known.length < effective.length) notes.push({ code: "currentOnly" });

  // Order: timeline by day, then person, then key; other views by person (nobody last), then day, then key.
  const timeline = query.view === "timeline";
  let shown = items;
  if (timeline) {
    const dated = items.filter((i) => i.day !== null);
    if (dated.length < items.length) notes.push({ code: "noDate", count: items.length - dated.length });
    shown = dated;
  }
  const nameKey = (i: Item): string | null => (i.memberId === null ? null : (nameOf.get(i.memberId) ?? ""));
  const cmpDay = (a: string | null, b: string | null): number =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1;
  const cmpName = (a: string | null, b: string | null): number =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b);
  const idOf = (i: Item): string =>
    i.kind === "ticket"
      ? i.key
      : i.kind === "pull"
        ? i.id
        : i.kind === "task"
          ? String(i.pointId)
          : i.kind === "meeting"
            ? String(i.meetingId)
            : String(i.memberId);
  const ordered = [...shown].sort((x, y) => {
    const byDay = cmpDay(x.day, y.day);
    const byName = cmpName(nameKey(x), nameKey(y));
    return (timeline ? byDay || byName : byName || byDay) || idOf(x).localeCompare(idOf(y), "en", { numeric: true });
  });

  return { query, items: ordered, groups, reviews, notes };
}
