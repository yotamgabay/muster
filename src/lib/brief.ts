/** What a lead should notice today. Pure: Snapshot in, short sentences out. */
import { type From, reviewFrom } from "@/components/source";
import { addDays, dayRange, formatDay, toDay } from "./dates";
import {
  amount,
  dist,
  isAuthor,
  isDoneIssue,
  isReviewIssue,
  issueFlows,
  isUnderWay,
  isWorkingDay,
  loginKey,
  memberStats,
  overdue,
  sizing,
  statusOn,
  type Unit,
  usualDays,
  workingDaysBetween,
} from "./metrics";
import { type Change, change, trend } from "./trends";
import type { Issue, IssueFlow, Member, PresenceStatus, PullRequest, Snapshot, Sprint, SprintPlan } from "./types";
import { WORKING_STATUSES } from "./types";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Durations in words: "3 hours" would mislead for working time, so under a day is just that. */
export const inDays = (n: number) => (n < 0.75 ? "less than a day" : plural(Math.round(n), "day"));
const firstName = (m: Member) => m.name.split(" ", 1).join("");

export interface Attention {
  kind: "blocked" | "review" | "slow" | "load" | "thin" | "unmarked";
  title: string;
  detail: string;
  href: string;
  external?: boolean;
  /** The active member the item is with, by full name. */
  who?: string;
  /** Working days the item has waited, for blocked, review and slow items. */
  days?: number;
}

/** Open pull requests nobody has reviewed after a full working day. */
export function waitingForReview(s: Snapshot, now: Date): { pull: PullRequest; days: number }[] {
  return s.pulls
    .filter((p) => !p.closedAt && !p.mergedAt && !p.firstReviewAt && !p.draft)
    .flatMap((pull) => {
      // Reviewers are the rest of the team, so the author's own days off do not stop the clock.
      const days = workingDaysBetween(s, null, pull.readyAt ?? pull.createdAt, now.toISOString());
      return days >= 1 ? [{ pull, days }] : [];
    })
    .sort((a, b) => b.days - a.days);
}

type NextSprint = { name: string; plan: SprintPlan } | null;

const taskKey = (key: string) => key.toUpperCase();

/** Unfinished work in any blocked status, longest blocked first. Aged from the move into the blocked status. */
function blockedTasks(
  s: Snapshot,
  flows: IssueFlow[],
  now: Date,
): { issue: Issue; days: number; memberId: number | null }[] {
  return flows
    .flatMap((f) =>
      f.blockedSince
        ? [
            {
              issue: f.issue,
              memberId: f.memberId,
              days: workingDaysBetween(s, null, f.blockedSince, now.toISOString()),
            },
          ]
        : [],
    )
    .sort((a, b) => b.days - a.days);
}

/** Keeps the first item for each task. Items without a task are always kept. */
function firstPerTask<T>(items: T[], task: (x: T) => string | null, shown: Set<string>): T[] {
  return items.filter((x) => {
    const key = task(x);
    if (key === null) return true;
    if (shown.has(taskKey(key))) return false;
    shown.add(taskKey(key));
    return true;
  });
}

function blockedItems(tasks: ReturnType<typeof blockedTasks>, names: Map<number, string>): Attention[] {
  return tasks.map(({ issue, days, memberId }) => ({
    kind: "blocked",
    title: `${issue.key} ${issue.summary}`,
    detail: `Blocked for ${inDays(days)}.`,
    href: issue.url,
    external: true,
    who: memberId === null ? undefined : names.get(memberId),
    days,
  }));
}

function reviewItems(waiting: ReturnType<typeof waitingForReview>, logins: Map<string, string>): Attention[] {
  return waiting.map((w) => ({
    kind: "review",
    title: w.pull.title,
    detail: `Pull request waiting ${inDays(w.days)} for a reviewer.`,
    href: w.pull.url,
    external: true,
    who: logins.get(loginKey(w.pull.author)),
    days: w.days,
  }));
}

function slowItems(slow: ReturnType<typeof overdue>, names: Map<number, string>): Attention[] {
  return slow.map(({ flow, usual }) => ({
    kind: "slow",
    title: `${flow.issue.key} ${flow.issue.summary}`,
    detail: `Under way for ${inDays(flow.ageDays)}. Similar work takes up to ${usual.toFixed(1)} days.`,
    href: flow.issue.url,
    external: true,
    who: names.get(flow.memberId),
    days: flow.ageDays,
  }));
}

/** One line, however many people: the next sprint's work is unevenly spread. */
function overloadItems(members: Map<number, Member>, next: NextSprint): Attention[] {
  if (!next) return [];
  const n = next.plan.members.filter(
    (m) => members.has(m.memberId) && m.basis !== "none" && (m.assigned ?? 0) > m.high,
  ).length;
  if (n < 1) return [];
  return [
    {
      kind: "load",
      title: `${next.name} work is unevenly spread`,
      detail: `More is assigned than usually fits for ${plural(n, "person", "people")}.`,
      href: "/planner",
    },
  ];
}

function thinDayItems(s: Snapshot, teamSize: number, day: string): Attention[] {
  const thin = thinDays(s, day, addDays(day, 14));
  const [soonest] = thin;
  if (!soonest) return [];
  const date = formatDay(soonest.day, { weekday: "short", day: "numeric", month: "short" });
  return [
    {
      kind: "thin",
      title: `Only ${soonest.present} of ${teamSize} in on ${date}`,
      detail:
        thin.length > 1
          ? `${plural(thin.length, "thin day")} in the next two weeks.`
          : "The only thin day in the next two weeks.",
      href: `/presence?month=${soonest.day.slice(0, 7)}`,
    },
  ];
}

function unmarkedItems(s: Snapshot, members: Member[], day: string): Attention[] {
  if (!isWorkingDay(s, null, day)) return [];
  const unmarked = members.filter((m) => !statusOn(s, m.id, day));
  if (!unmarked.length) return [];
  return [
    {
      kind: "unmarked",
      title: `${plural(unmarked.length, "person", "people")} not marked today`,
      detail: unmarked.map(firstName).join(", "),
      href: "/presence",
    },
  ];
}

/** The work to look at: blocked, then waiting for review, then slow. Each task appears once. */
export function workItems(s: Snapshot, now: Date = new Date()): Attention[] {
  const day = toDay(now);
  const flows = issueFlows(s, now);
  // Each task appears once: blocked beats waiting for review, which beats slow.
  const shown = new Set<string>();
  const blocked = firstPerTask(blockedTasks(s, flows, now), (x) => x.issue.key, shown);
  const review = firstPerTask(waitingForReview(s, now), (w) => w.pull.issueKey, shown);
  const slow = firstPerTask(overdue(s, flows, day), (x) => x.flow.issue.key, shown);
  // Only active people are named: a task of someone who has left stays on the list, without a name.
  const active = s.members.filter((m) => m.active);
  const names = new Map(active.map((m) => [m.id, m.name] as const));
  const logins = new Map(active.flatMap((m) => (m.githubLogin ? [[loginKey(m.githubLogin), m.name] as const] : [])));
  return [...blockedItems(blocked, names), ...reviewItems(review, logins), ...slowItems(slow, names)];
}

/** Most urgent first. `next` is the plan for the coming sprint, if there is one. */
export function needsYou(s: Snapshot, next: NextSprint, now: Date = new Date()): Attention[] {
  const day = toDay(now);
  const members = s.members.filter((m) => m.active);
  const byId = new Map(members.map((m) => [m.id, m]));
  return [
    ...workItems(s, now),
    ...overloadItems(byId, next),
    ...thinDayItems(s, members.length, day),
    ...unmarkedItems(s, members, day),
  ];
}

/** Working days when at most half the team is available, today excluded. */
export function thinDays(s: Snapshot, from: string, to: string): { day: string; present: number }[] {
  const members = s.members.filter((m) => m.active);
  if (members.length < 3) return [];
  return dayRange(addDays(from, 1), to)
    .filter((d) => isWorkingDay(s, null, d))
    .map((day) => ({ day, present: members.filter((m) => isWorkingDay(s, m.id, day)).length }))
    .filter((x) => x.present <= members.length / 2);
}

export type Health = "good" | "tight" | "over" | "unknown";
/** Open work against what the team usually finishes in the days left. */
export function sprintHealth(plan: SprintPlan): Health {
  const load = plan.assigned + plan.unassigned;
  if (plan.members.every((m) => m.basis === "none")) return "unknown";
  return load > plan.high ? "over" : load > plan.likely ? "tight" : "good";
}
const SAYS: Record<Health, string> = {
  good: "is on track",
  tight: "is tight",
  over: "has too much in it",
  unknown: "",
};
/** The sprint in words: a title and how much is left. */
export function sprintWords(
  name: string,
  plan: SprintPlan,
  left: number,
  unit: Unit = "tickets",
): { title: string; left: string } {
  const health = sprintHealth(plan);
  return {
    title: health === "unknown" ? `${name} is running` : `${name} ${SAYS[health]}`,
    left: `${amount(plan.assigned + plan.unassigned, unit)} left and ${left ? plural(left, "working day") : "no working days"} to go.`,
  };
}

export interface Headcount {
  total: number;
  here: number;
  away: number;
  unmarked: number;
  title: string;
}
/** Active members on a day: in, away and not marked add up to the total. */
export function headcount(s: Snapshot, day: string): Headcount {
  const members = s.members.filter((m) => m.active);
  const statuses = members.map((m) => statusOn(s, m.id, day));
  const total = members.length;
  const here = statuses.filter((x) => x !== null && WORKING_STATUSES.includes(x)).length;
  const unmarked = statuses.filter((x) => x === null).length;
  const holiday = s.holidays.find((h) => h.day === day);
  const title =
    !isWorkingDay(s, null, day) && unmarked === total
      ? holiday
        ? `Today is ${holiday.name}`
        : "Nobody is due in today"
      : `${here} of ${total} in today`;
  return { total, here, away: total - here - unmarked, unmarked, title };
}
export const isCount = (c: Headcount) => c.title === `${c.here} of ${c.total} in today`;

export interface TeamGroup {
  name: string;
  members: Member[];
  here: number;
  total: number;
  title: string;
}
/**
 * One entry per group of active people, in name order, with "No group" last. Nothing when fewer than
 * two groups are named, since a single group would only repeat the headline.
 */
export function teamGroups(s: Snapshot, day: string): TeamGroup[] {
  const buckets = new Map<string, { name: string; members: Member[] }>();
  for (const m of s.members.filter((x) => x.active)) {
    const name = m.groupName.trim();
    const key = name.toLowerCase() === "no group" ? "" : name.replace(/\s+/g, " ").toLowerCase();
    const bucket = buckets.get(key) ?? { name: key ? name : "No group", members: [] };
    bucket.members.push(m);
    buckets.set(key, bucket);
  }
  const named = [...buckets.entries()].filter(([key]) => key !== "");
  if (named.length < 2) return [];
  const ordered = named.map(([, b]) => b).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const none = buckets.get("");
  if (none) ordered.push(none);
  const whole = isCount(headcount(s, day));
  return ordered.map(({ name, members }) => {
    const c = headcount({ ...s, members }, day);
    return {
      name,
      members,
      here: c.here,
      total: c.total,
      title: whole ? `${name}: ${c.here} of ${c.total} in` : `${name}: ${plural(c.total, "person", "people")}`,
    };
  });
}

/** Team review time now against a month ago, and how many finished reviews it is based on. */
export function reviewStat(s: Snapshot, flows: IssueFlow[], now: Date): (Change & { n: number }) | null {
  const c = change(trend(s, flows, now), "review");
  if (!c) return null;
  const day = toDay(now);
  const start = addDays(day, -27);
  const active = new Set(s.members.filter((m) => m.active).map((m) => m.id));
  const n = flows.filter((f) => {
    if (f.reviewDays === null || f.memberId === null || !active.has(f.memberId) || !f.doneAt) return false;
    const done = toDay(new Date(f.doneAt));
    return done >= start && done <= day;
  }).length;
  return { ...c, n };
}

export interface TodayRow {
  /** The ticket key, or the pull request's id for a pull request with no ticket. */
  id: string;
  ticket: string | null;
  title: string;
  href: string;
  state: "blocked" | "review" | "progress" | "done";
  /** Working days: blocked for, under way for, or the cycle of a finished ticket. */
  days: number | null;
  /** The usual time for similar finished work, and how many finished tickets it rests on. */
  usual: number | null;
  n: number;
  over: boolean;
  /** Working days a pull request has waited for a reviewer, and where it is. */
  wait: { days: number; href: string } | null;
}

export interface TodayPerson {
  /** null for blocked work and waiting pull requests with no active owner. */
  member: Member | null;
  status: PresenceStatus | null;
  rows: TodayRow[];
}

const STATE_ORDER: Record<TodayRow["state"], number> = { blocked: 0, review: 1, progress: 2, done: 3 };

/** The last team working day before `day`. Fourteen days at most, so an odd calendar cannot loop. */
export function previousWorkingDay(s: Snapshot, day: string): string {
  let since = addDays(day, -1);
  for (let i = 0; i < 14 && !isWorkingDay(s, null, since); i++) since = addDays(since, -1);
  return since;
}

/**
 * Every active person once, in name order, even with nothing to show. Rows are work under way and work finished since
 * the previous working day. Work with no active owner comes last, under no member.
 */
export function todayPeople(s: Snapshot, now: Date = new Date()): TodayPerson[] {
  const day = toDay(now);
  const since = previousWorkingDay(s, day);
  const nowIso = now.toISOString();
  const flows = issueFlows(s, now);
  const limit = usualDays(s, flows, day);
  const active = s.members.filter((m) => m.active);
  const activeIds = new Set(active.map((m) => m.id));

  const flowRow = (f: IssueFlow): TodayRow | null => {
    const ticket = { id: f.issue.key, ticket: f.issue.key, title: f.issue.summary, href: f.issue.url, wait: null };
    if (f.doneAt) {
      if (toDay(new Date(f.doneAt)) < since) return null;
      return { ...ticket, state: "done", days: f.cycleDays, usual: null, n: 0, over: false };
    }
    if (!isUnderWay(f)) return null;
    if (f.blockedSince) {
      const days = workingDaysBetween(s, null, f.blockedSince, nowIso);
      return { ...ticket, state: "blocked", days, usual: null, n: 0, over: false };
    }
    const lim = limit(f.issue);
    const state = isReviewIssue(s, f.issue) ? "review" : "progress";
    const over = lim.usual !== null && f.ageDays > lim.usual;
    return { ...ticket, state, days: f.ageDays, usual: lim.usual, n: lim.n, over };
  };

  const buckets = new Map<number | null, TodayRow[]>();
  const put = (owner: number | null, row: TodayRow) => {
    const list = buckets.get(owner);
    if (list) list.push(row);
    else buckets.set(owner, [row]);
  };
  const byTicket = new Map<string, TodayRow>();
  for (const f of flows) {
    const row = flowRow(f);
    if (!row) continue;
    const owner = f.memberId !== null && activeIds.has(f.memberId) ? f.memberId : null;
    // Work with no active owner is shown only while it is blocked.
    if (owner === null && row.state !== "blocked") continue;
    put(owner, row);
    byTicket.set(f.issue.key.toUpperCase(), row);
  }

  // The longest wait per ticket shows on its row. A pull request with no row of its own gets one under its author, or under no one.
  const owners = new Map(active.flatMap((m) => (m.githubLogin ? [[loginKey(m.githubLogin), m.id] as const] : [])));
  for (const w of waitingForReview(s, now)) {
    const hit = w.pull.issueKey ? byTicket.get(w.pull.issueKey.toUpperCase()) : undefined;
    if (hit) {
      if (!hit.wait) hit.wait = { days: w.days, href: w.pull.url };
      continue;
    }
    put(owners.get(loginKey(w.pull.author)) ?? null, {
      id: `pull:${w.pull.id}`,
      ticket: null,
      title: w.pull.title,
      href: w.pull.url,
      state: "review",
      days: w.days,
      usual: null,
      n: 0,
      over: false,
      wait: null,
    });
  }

  const order = (a: TodayRow, b: TodayRow) =>
    STATE_ORDER[a.state] - STATE_ORDER[b.state] || (b.days ?? -1) - (a.days ?? -1) || a.id.localeCompare(b.id);
  const people: TodayPerson[] = [...active]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((member) => ({
      member,
      status: statusOn(s, member.id, day),
      rows: (buckets.get(member.id) ?? []).sort(order),
    }));
  const unowned = (buckets.get(null) ?? []).sort(order);
  if (unowned.length) people.push({ member: null, status: null, rows: unowned });
  return people;
}

export interface Away {
  member: Member;
  /** The first and last day of the run, both on the team's working days. */
  from: string;
  to: string;
}

const isAway = (s: Snapshot, memberId: number, day: string) => {
  const status = statusOn(s, memberId, day);
  return status !== null && !WORKING_STATUSES.includes(status);
};

/**
 * Each active person's first run of days away that starts in the coming week, in name order. The run goes on over
 * the team's working days while the person stays away, for 30 days at most.
 */
export function awayAhead(s: Snapshot, day: string): Away[] {
  return [...s.members.filter((m) => m.active)]
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((member) => {
      const from = dayRange(day, addDays(day, 6)).find((d) => isWorkingDay(s, null, d) && isAway(s, member.id, d));
      if (!from) return [];
      let to = from;
      for (const d of dayRange(addDays(from, 1), addDays(from, 30))) {
        if (!isWorkingDay(s, null, d)) continue;
        if (!isAway(s, member.id, d)) break;
        to = d;
      }
      return [{ member, from, to }];
    });
}

export interface Burndown {
  total: number;
  days: string[];
  /** One value per point in time: the start, then the end of each day in `days`. */
  ideal: number[];
  actual: number[];
}

/** Work left in a sprint day by day: the straight line to zero on working days, and what is really done. */
export function burndown(s: Snapshot, sprint: Sprint, now: Date = new Date()): Burndown | null {
  if (!sprint.startAt || !sprint.endAt) return null;
  const issues = s.issues.filter((x) => x.sprintId === sprint.id);
  const sz = sizing(s);
  const total = issues.reduce((n, x) => n + (sz.of(x) ?? 0), 0);
  if (!total) return null;
  const day = toDay(now);
  const start = toDay(new Date(sprint.startAt));
  const end = toDay(new Date(sprint.endAt));
  // Day strings compare correctly as text. The range runs to the sprint's end, or to today when it is overrunning.
  const days = end > day ? dayRange(start, end) : dayRange(start, day);
  const working = dayRange(start, end).filter((d) => isWorkingDay(s, null, d));
  const flows = new Map(issueFlows(s, now).map((f) => [f.issue.key, f]));
  // When each finished issue left the sprint. One with no date is treated as gone from the start.
  const leaves = issues
    .filter((x) => isDoneIssue(s, x))
    .map((x) => {
      const at = flows.get(x.key)?.doneAt ?? x.resolvedAt;
      return { points: sz.of(x) ?? 0, day: at ? toDay(new Date(at)) : start };
    });
  const ideal = [
    total,
    ...days.map((d) => (d >= end ? 0 : total * (1 - working.filter((w) => w <= d).length / (working.length || 1)))),
  ];
  const actual = [total];
  for (const d of days) {
    if (d > day) break;
    actual.push(total - leaves.filter((x) => x.day <= d).reduce((n, x) => n + x.points, 0));
  }
  return { total, days, ideal, actual };
}

export interface StandupRow {
  member: Member;
  finished: IssueFlow[];
  opened: PullRequest[];
  now: (IssueFlow & { late: boolean; inReview: boolean; blockedDays: number | null })[];
}
export interface Standup {
  since: string;
  rows: StandupRow[];
  away: { member: Member; status: PresenceStatus }[];
}

/** Everything since the start of the previous team working day. */
export function standup(s: Snapshot, now: Date = new Date()): Standup {
  const day = toDay(now);
  const since = previousWorkingDay(s, day);
  const flows = issueFlows(s, now);
  const late = new Set(overdue(s, flows, day).map((x) => x.flow.issue.key));
  const out: Standup = { since, rows: [], away: [] };
  for (const member of s.members.filter((m) => m.active)) {
    const status = statusOn(s, member.id, day);
    if (status && !WORKING_STATUSES.includes(status)) {
      out.away.push({ member, status });
      continue;
    }
    const mine = flows.filter((f) => f.memberId === member.id);
    const finished = mine.filter((f) => f.doneAt && toDay(new Date(f.doneAt)) >= since);
    const done = new Set(finished.map((f) => f.issue.key));
    out.rows.push({
      member,
      finished,
      opened: s.pulls.filter(
        (p) => isAuthor(member, p) && toDay(new Date(p.createdAt)) >= since && !(p.issueKey && done.has(p.issueKey)),
      ),
      now: mine
        .filter(isUnderWay)
        .sort((a, b) => b.ageDays - a.ageDays)
        .map((f) => ({
          ...f,
          late: late.has(f.issue.key),
          inReview: isReviewIssue(s, f.issue),
          // Team calendar, not the person's days off, the same as Today.
          blockedDays: f.blockedSince ? workingDaysBetween(s, null, f.blockedSince, now.toISOString()) : null,
        })),
    });
  }
  return out;
}

/** The note after a Standup line: time blocked for a blocked ticket, otherwise time under way. */
export function standupNote(f: StandupRow["now"][number]): string {
  if (f.blockedDays !== null) return `${f.issue.key}, blocked for ${inDays(f.blockedDays)}`;
  const review = f.late && f.inReview ? ", in review" : "";
  const age = f.ageDays === null ? "" : `, ${inDays(f.ageDays)}`;
  return `${f.issue.key}${review}${age}${f.late ? " so far" : ""}`;
}

/** The line for what a Standup row cannot show: without a Jira account its tickets are unknown, not none. */
export function standupGap(r: StandupRow): string | null {
  if (!r.member.jiraAccountId) return "Jira not linked";
  return r.finished.length || r.opened.length || r.now.length ? null : "No tracked work";
}

/** Plain text for pasting into a chat. */
export function standupText(st: Standup, day: string): string {
  const issue = (f: IssueFlow) => `${f.issue.key} ${f.issue.summary}`;
  const lines = [`Standup, ${formatDay(day, { weekday: "long", day: "numeric", month: "long" })}`];
  for (const r of st.rows) {
    lines.push("", r.member.name);
    for (const f of r.finished) lines.push(`- Finished: ${issue(f)}`);
    for (const p of r.opened) lines.push(`- Opened pull request: ${p.title}`);
    for (const f of r.now)
      lines.push(
        `- ${f.blockedSince ? "Blocked" : f.inReview ? "In review" : "In progress"}: ${issue(f)}${f.late ? " (longer than usual)" : ""}`,
      );
    const gap = standupGap(r);
    if (gap) lines.push(`- ${gap}`);
  }
  if (st.away.length) lines.push("", `Away: ${st.away.map((a) => a.member.name).join(", ")}`);
  return lines.join("\n");
}

/** Plain text for an update: no names, no reasons for absence. Numbers come from the same functions as the page. */
export function todayText(
  day: string,
  count: Headcount,
  sprint: { title: string; left: string } | null,
  work: Attention[],
  groups: TeamGroup[] = [],
): string {
  const { total, here, away, unmarked } = count;
  const lines = [formatDay(day, { weekday: "long", day: "numeric", month: "long" }), ""];
  lines.push(isCount(count) ? `${here} of ${total} in, ${away} away, ${unmarked} not marked.` : `${count.title}.`);
  if (isCount(count)) for (const g of groups) lines.push(`- ${g.title}`);
  if (sprint) lines.push(`${sprint.title}. ${sprint.left}`);
  if (work.length) {
    lines.push("", "Needs attention:");
    for (const w of work.slice(0, 5)) lines.push(`- ${w.title}: ${w.detail}`);
    if (work.length > 5) lines.push(`- And ${work.length - 5} more`);
  }
  return lines.join("\n");
}

/** Conversation starters for a 1:1: something to thank them for first, then things to ask about. */
export function talkingPoints(
  s: Snapshot,
  memberId: number,
  now: Date = new Date(),
): { text: string; from: From | null }[] {
  const out: { text: string; from: From | null }[] = [];
  const day = toDay(now),
    from = addDays(day, -29);
  const flows = issueFlows(s, now);
  const recent = flows.filter(
    (f) => f.memberId === memberId && f.doneAt && toDay(new Date(f.doneAt)) >= addDays(day, -14),
  );
  const sz = sizing(s);
  const best = [...recent].sort((a, b) => (sz.of(b.issue) ?? 0) - (sz.of(a.issue) ?? 0))[0];
  if (best) out.push({ text: `Finished ${best.issue.key}, ${best.issue.summary}. Worth a mention.`, from: "jira" });
  for (const { flow } of overdue(s, flows, day)
    .filter((x) => x.flow.memberId === memberId)
    .slice(0, 2)) {
    out.push({
      text: `${flow.issue.key}, ${flow.issue.summary}, is taking longer than usual. What is in the way?`,
      from: "jira",
    });
  }
  const stats = memberStats(s, from, day, now);
  const mine = stats.find((x) => x.memberId === memberId);
  const team = dist(stats.map((x) => x.review.median));
  const theirs = mine && mine.review.n >= 3 ? mine.review.median : null;
  const usual = team.n >= 3 ? team.median : null;
  if (theirs !== null && usual !== null && theirs > usual * 1.5 && theirs - usual >= 0.5) {
    const activeIds = new Set(s.members.filter((m) => m.active).map((m) => m.id));
    const finishedTeam = flows.filter(
      (f) =>
        f.memberId !== null &&
        activeIds.has(f.memberId) &&
        f.doneAt !== null &&
        toDay(new Date(f.doneAt)) >= from &&
        toDay(new Date(f.doneAt)) <= day,
    );
    const source = reviewFrom(finishedTeam, "reviewDays");
    out.push({
      text: `Their tickets wait in review ${theirs.toFixed(1)} days, the team’s usual is ${usual.toFixed(1)}. Are reviewers hard to find?`,
      from: source,
    });
  }
  const doing = mine ? mine.inProgress.filter((f) => f.blockedSince === null) : [];
  if (doing.length >= 4)
    out.push({ text: `${doing.length} tickets in progress at once. Can some wait?`, from: "jira" });
  const marks = s.presence.filter((p) => p.memberId === memberId).sort((a, b) => a.day.localeCompare(b.day));
  const cutoff = addDays(day, -90);
  if (marks[0] && marks[0].day <= cutoff && !marks.some((p) => p.status === "vacation" && p.day > cutoff))
    out.push({ text: "No vacation in the last 90 days, and none booked. Do they need a break?", from: null });
  return out;
}
