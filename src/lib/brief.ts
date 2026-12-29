/** What a lead should notice today. Pure: Snapshot in, short sentences out. */
import { type From, reviewFrom } from "@/components/source";
import { en } from "@/strings/en";
import { addDays, formatDay, toDay } from "./dates";
import {
  dist,
  isAuthor,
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
import type { Issue, IssueFlow, Member, PresenceStatus, PullRequest, Snapshot, SprintPlan } from "./types";
import { WORKING_STATUSES } from "./types";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Durations in words: "3 hours" would mislead for working time, so under a day is just that. */
export const inDays = (n: number) => (n < 0.75 ? "less than a day" : plural(Math.round(n), "day"));

export interface Attention {
  kind: "blocked" | "review" | "slow";
  title: string;
  href: string;
  external?: boolean;
  /** The active member the item is with, by full name. */
  who?: string;
  /** Working days the item has waited, for blocked, review and slow items. */
  days?: number;
  /** For slow items: how long similar finished work usually takes, in days. */
  usual?: number;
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

const taskKey = (key: string) => key.toUpperCase();

/** Unfinished work in any blocked status, longest blocked first. Aged from the move into the blocked status. */
export function blockedTasks(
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
export function firstPerTask<T>(items: T[], task: (x: T) => string | null, shown: Set<string>): T[] {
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
    href: flow.issue.url,
    external: true,
    who: names.get(flow.memberId),
    days: flow.ageDays,
    usual,
  }));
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

export type Health = "good" | "tight" | "over" | "unknown";
/** Open work against what the team usually finishes in the days left. */
export function sprintHealth(plan: SprintPlan): Health {
  const load = plan.assigned + plan.unassigned;
  if (plan.members.every((m) => m.basis === "none")) return "unknown";
  return load > plan.high ? "over" : load > plan.likely ? "tight" : "good";
}

export interface Headcount {
  total: number;
  here: number;
  away: number;
  unmarked: number;
  title: string;
  /** The name of the holiday when the day is off with nobody marked, else null. */
  holiday: string | null;
}
/** Active members on a day: in, away and not marked add up to the total. */
export function headcount(s: Snapshot, day: string): Headcount {
  const members = s.members.filter((m) => m.active);
  const statuses = members.map((m) => statusOn(s, m.id, day));
  const total = members.length;
  const here = statuses.filter((x) => x !== null && WORKING_STATUSES.includes(x)).length;
  const unmarked = statuses.filter((x) => x === null).length;
  const holiday = s.holidays.find((h) => h.day === day);
  const off = !isWorkingDay(s, null, day) && unmarked === total;
  const title = off
    ? holiday
      ? `Today is ${holiday.name}`
      : "Nobody is due in today"
    : `${here} of ${total} in today`;
  return { total, here, away: total - here - unmarked, unmarked, title, holiday: off ? (holiday?.name ?? null) : null };
}
export const isCount = (c: Headcount) => c.title === `${c.here} of ${c.total} in today`;

export interface TeamGroup {
  name: string;
  members: Member[];
  here: number;
  total: number;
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
  return ordered.map(({ name, members }) => {
    const c = headcount({ ...s, members }, day);
    return { name, members, here: c.here, total: c.total };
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
export function standupNote(
  f: StandupRow["now"][number],
  words: typeof en.standup.text = en.standup.text,
  duration: (n: number) => string = en.today.duration,
): string {
  if (f.blockedDays !== null) return `${f.issue.key}, ${words.blockedFor(duration(f.blockedDays))}`;
  const review = f.late && f.inReview ? `, ${words.inReview}` : "";
  const age = f.ageDays === null ? "" : `, ${duration(f.ageDays)}`;
  return `${f.issue.key}${review}${age}${f.late ? ` ${words.soFar}` : ""}`;
}

/** The line for what a Standup row cannot show: without a Jira account its tickets are unknown, not none. */
export function standupGap(
  r: StandupRow,
  words: typeof en.standup = en.standup,
  notLinked: string = en.today.notLinked,
): string | null {
  if (!r.member.jiraAccountId) return notLinked;
  return r.finished.length || r.opened.length || r.now.length ? null : words.noTracked;
}

/** Plain text for pasting into a chat. The words and the date are in the given language. */
export function standupText(
  st: Standup,
  day: string,
  words: typeof en.standup = en.standup,
  locale = "en-GB",
  notLinked: string = en.today.notLinked,
): string {
  const issue = (f: IssueFlow) => `${f.issue.key} ${f.issue.summary}`;
  const lines = [words.text.header(formatDay(day, { weekday: "long", day: "numeric", month: "long" }, locale))];
  for (const r of st.rows) {
    lines.push("", r.member.name);
    for (const f of r.finished) lines.push(`- ${words.tags.finished}: ${issue(f)}`);
    for (const p of r.opened) lines.push(`- ${words.text.openedPr}: ${p.title}`);
    for (const f of r.now) {
      const tag = f.blockedSince ? words.tags.blocked : f.inReview ? words.tags.inReview : words.text.inProgress;
      lines.push(`- ${tag}: ${issue(f)}${f.late ? ` ${words.text.longer}` : ""}`);
    }
    const gap = standupGap(r, words, notLinked);
    if (gap) lines.push(`- ${gap}`);
  }
  if (st.away.length) lines.push("", words.text.away(st.away.map((a) => a.member.name).join(", ")));
  return lines.join("\n");
}

/**
 * Plain text for an update: no names, no reasons for absence. Numbers come from the same functions as the page.
 * The words are in the given language, and the date is formatted in its locale.
 */
export function todayText(
  day: string,
  count: Headcount,
  sprint: { name: string; plan: SprintPlan; left: number; unit: Unit } | null,
  work: Attention[],
  groups: TeamGroup[] = [],
  words: typeof en.today.text = en.today.text,
  locale = "en-GB",
  duration: (n: number) => string = en.today.duration,
): string {
  const { total, here, away, unmarked } = count;
  const lines = [formatDay(day, { weekday: "long", day: "numeric", month: "long" }, locale), ""];
  if (isCount(count)) {
    lines.push(words.count(here, total, away, unmarked));
    for (const g of groups) {
      const name = g.name === "No group" ? words.noGroup : g.name;
      lines.push(`- ${words.groupCount(name, g.here, g.total)}`);
    }
  } else lines.push(count.holiday === null ? words.nobody : words.holiday(count.holiday));
  if (sprint) {
    const load = Math.round((sprint.plan.assigned + sprint.plan.unassigned) * 10) / 10;
    const amount = sprint.unit === "days" ? words.estimated(load) : words.tickets(load);
    lines.push(`${words.health[sprintHealth(sprint.plan)](sprint.name)}. ${words.left(amount, sprint.left)}`);
  }
  if (work.length) {
    lines.push("", words.attention);
    for (const w of work.slice(0, 5)) lines.push(`- ${w.title}: ${workDetail(w, words, duration)}`);
    if (work.length > 5) lines.push(`- ${words.more(work.length - 5)}`);
  }
  return lines.join("\n");
}

/** What a work item says about its wait, in the given words. */
function workDetail(w: Attention, words: typeof en.today.text, duration: (n: number) => string): string {
  const time = duration(w.days ?? 0);
  if (w.kind === "blocked") return words.blocked(time);
  if (w.kind === "review") return words.review(time);
  return words.slow(time, words.usual(w.usual ?? 0, duration));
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
