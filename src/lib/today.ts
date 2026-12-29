/** What the Today screen shows. Pure: data in, numbers and ids out, no words. */
import { blockedTasks, firstPerTask, todayPeople, waitingForReview } from "./brief";
import { dayRange, toDay } from "./dates";
import type { LibraryRow } from "./meetings/store";
import { memberName } from "./member-name";
import {
  isDoneIssue,
  isReviewIssue,
  issueFlows,
  isWorkingDay,
  loginKey,
  overdue,
  sizing,
  statusOn,
  type Unit,
  workingDaysBetween,
} from "./metrics";
import { shortNames } from "./names";
import type { Issue, MeetingPoint, Member, PresenceStatus, PullActivity, PullRequest, Snapshot } from "./types";
import { WORKING_STATUSES } from "./types";

export type TaskItem = {
  kind: "blocked" | "slow";
  id: string;
  issue: Issue;
  memberId: number | null;
  /** Working days blocked, or under way when slow. */
  days: number;
};
export type PullItem = {
  kind: "review" | "failing" | "ready";
  id: string;
  pull: PullRequest;
  /** Working days waiting for a first review, null when it is not late. */
  days: number | null;
};
export type MeetingItem = {
  kind: "meeting";
  id: "meeting";
  /** Tasks nobody has checked, over every meeting that is not a 1:1. */
  count: number;
  /** The newest meeting with one, its title, and the line of its first unchecked task. */
  meetingId: number;
  title: string;
  line: number | null;
};
export type TodayItem = TaskItem | PullItem | MeetingItem;

export type TodayMeeting = Pick<LibraryRow, "id" | "title" | "kind" | "toCheck">;

/** The newest commit, if any was read. */
export function lastCommit(activity: PullActivity | undefined): PullActivity["commits"][number] | undefined {
  const commits = [...(activity?.commits ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return commits.at(-1);
}

/** The result of the checks on the last commit, or null when there are none. */
export function lastChecks(activity: PullActivity | undefined): "passed" | "failed" | null {
  return lastCommit(activity)?.checks ?? null;
}

/** Where each reviewer other than the author stands. A comment does not change it. */
export function standing(
  pull: PullRequest,
  activity: PullActivity | undefined,
): { approvers: string[]; changes: boolean; changers: string[] } {
  const latest = new Map<string, { author: string; state: string }>();
  const reviews = [...(activity?.reviews ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const r of reviews) {
    if (r.state === "commented" || loginKey(r.author) === loginKey(pull.author)) continue;
    latest.set(loginKey(r.author), r);
  }
  const all = [...latest.values()];
  const changers = all.filter((r) => r.state === "changes").map((r) => r.author);
  return {
    approvers: all.filter((r) => r.state === "approved").map((r) => r.author),
    changes: changers.length > 0,
    changers,
  };
}

/**
 * What the lead can act on: blocked work, late reviews and failing checks, slow tickets, pull requests ready to merge,
 * then meeting tasks to check. One item per ticket. A snoozed item is left out on the day it was snoozed.
 */
export function todayItems(
  s: Snapshot,
  activity: PullActivity[],
  meetings: TodayMeeting[],
  pointsOf: (meetingId: number) => MeetingPoint[],
  snoozes: Record<string, string> = {},
  now: Date = new Date(),
): TodayItem[] {
  const day = toDay(now);
  const flows = issueFlows(s, now);
  const byPull = new Map(activity.map((a) => [a.pullId, a]));
  const shown = new Set<string>();

  const blocked: TaskItem[] = firstPerTask(blockedTasks(s, flows, now), (x) => x.issue.key, shown).map((x) => ({
    kind: "blocked",
    id: `task:${x.issue.key}`,
    issue: x.issue,
    memberId: x.memberId,
    days: x.days,
  }));

  const open = s.pulls.filter((p) => !p.closedAt && !p.mergedAt && !p.draft);
  const failed = (p: PullRequest) => lastChecks(byPull.get(p.id)) === "failed";
  const late = waitingForReview(s, now);
  const lateIds = new Set(late.map((w) => w.pull.id));
  const needsWork = [
    ...late,
    ...open.filter((p) => !lateIds.has(p.id) && failed(p)).map((pull) => ({ pull, days: null })),
  ];
  const reviews: PullItem[] = firstPerTask(needsWork, (x) => x.pull.issueKey, shown).map(({ pull, days }) => ({
    kind: failed(pull) ? "failing" : "review",
    id: `pull:${pull.id}`,
    pull,
    days,
  }));

  const slow: TaskItem[] = firstPerTask(overdue(s, flows, day), (x) => x.flow.issue.key, shown).map(({ flow }) => ({
    kind: "slow",
    id: `task:${flow.issue.key}`,
    issue: flow.issue,
    memberId: flow.memberId,
    days: flow.ageDays,
  }));

  const mergeable = open.filter((p) => {
    const { approvers, changes } = standing(p, byPull.get(p.id));
    return approvers.length > 0 && !changes && !failed(p) && !lateIds.has(p.id);
  });
  const ready: PullItem[] = firstPerTask(mergeable, (p) => p.issueKey, shown).map((pull) => ({
    kind: "ready",
    id: `pull:${pull.id}`,
    pull,
    days: null,
  }));

  const items: TodayItem[] = [...blocked, ...reviews, ...slow, ...ready].filter((x) => snoozes[x.id] !== day);

  // 1:1s are private, so their tasks never show here.
  const unchecked = meetings.filter((m) => m.kind !== "oneonone" && m.toCheck > 0);
  const newest = unchecked[0];
  if (newest) {
    const first = pointsOf(newest.id)
      .filter((p) => p.kind === "todo" && !p.done && (p.state ?? "suggested") === "suggested")
      .sort((a, b) => (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER))[0];
    items.push({
      kind: "meeting",
      id: "meeting",
      count: unchecked.reduce((n, m) => n + m.toCheck, 0),
      meetingId: newest.id,
      title: newest.title,
      line: first?.line ?? null,
    });
  }
  return items;
}

/**
 * From lines ordered newest meeting first and then by line, the last one in the newest meeting that names the ticket.
 * WEB-12 does not name WEB-1.
 */
export function newestMention<T extends { meetingId: number; text: string }>(lines: T[], key: string): T | null {
  const names = new RegExp(`(?<![A-Za-z0-9_])${key}(?![0-9])`, "i");
  const found = lines.filter((l) => names.test(l.text));
  return found.findLast((l) => l.meetingId === found[0]?.meetingId) ?? null;
}

export interface Stages {
  /** Working days in To do, In progress, In review and Done. Null when the stage was not reached. */
  days: (number | null)[];
  /** The stage the ticket is in now. */
  current: number;
}

const sameStatus = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Time an unfinished ticket has spent in each stage. */
export function stageDays(s: Snapshot, key: string, now: Date = new Date()): Stages {
  const flow = issueFlows(s, now).find((f) => f.issue.key === key);
  const issue = flow?.issue ?? s.issues.find((i) => i.key === key);
  if (!issue) return { days: [null, null, null, null], current: 0 };
  const nowIso = now.toISOString();
  const dev = flow?.devStartedAt ?? null;
  // Review without development: the work started in review.
  let review = dev ? null : (flow?.startedAt ?? null);
  let current = review ? 2 : 0;
  if (dev) {
    const moves = s.transitions
      .filter((t) => t.issueKey === key && Date.parse(t.at) >= Date.parse(dev))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    review = moves.find((t) => isReviewIssue(s, { ...issue, status: t.to }))?.at ?? null;
    // The stage is the last development or review status the ticket moved into, so a move back from review counts.
    const last = moves.findLast(
      (t) => isReviewIssue(s, { ...issue, status: t.to }) || s.settings.devStatuses.some((x) => sameStatus(x, t.to)),
    );
    current = last && isReviewIssue(s, { ...issue, status: last.to }) ? 2 : 1;
  }
  const between = (from: string, to: string) => workingDaysBetween(s, null, from, to);
  return {
    days: [
      between(issue.createdAt, dev ?? review ?? nowIso),
      dev ? between(dev, review ?? nowIso) : null,
      review ? between(review, nowIso) : null,
      null,
    ],
    current,
  };
}

export interface Pace {
  name: string;
  unit: Unit;
  total: number;
  done: number;
  /** Today's place among the sprint's team working days, and how many there are. Both 0 without a start. */
  day: number;
  days: number;
  /** How much less is done than a steady pace would have done. 0 when on pace. */
  behind: number;
  /** The sprint's last day, and whether it has passed. */
  end: string;
  ended: boolean;
}

/** The running sprint against a steady pace. Null when no sprint with an end is running. */
export function sprintPace(s: Snapshot, now: Date = new Date()): Pace | null {
  const sprint = s.sprints.find((x) => x.state === "active" && x.endAt);
  if (!sprint?.endAt) return null;
  const today = toDay(now);
  const end = toDay(new Date(sprint.endAt));
  const working = sprint.startAt
    ? dayRange(toDay(new Date(sprint.startAt)), end).filter((d) => isWorkingDay(s, null, d))
    : [];
  const sz = sizing(s);
  const issues = s.issues.filter((x) => x.sprintId === sprint.id);
  const sum = (list: Issue[]) => Math.round(list.reduce((n, x) => n + (sz.of(x) ?? 0), 0) * 10) / 10;
  const total = sum(issues);
  const done = sum(issues.filter((x) => isDoneIssue(s, x)));
  const day = working.filter((d) => d <= today).length;
  const gap = working.length ? (total * day) / working.length - done : 0;
  const behind = sz.unit === "tickets" ? Math.round(gap) : Math.round(gap * 10) / 10;
  return {
    name: sprint.name,
    unit: sz.unit,
    total,
    done,
    day,
    days: working.length,
    behind: behind > 0 ? behind : 0,
    end,
    ended: today > end,
  };
}

export interface Doing {
  member: Member;
  /** Their first name, or the whole name where another person shares it. */
  name: string;
  /** Set when they are away today. */
  away: PresenceStatus | null;
  /** The title of their first unfinished ticket. */
  title: string | null;
}

/** What each active person is doing now, in name order. */
export function doingNow(s: Snapshot, now: Date = new Date()): Doing[] {
  const day = toDay(now);
  const people = todayPeople(s, now).flatMap((p) => (p.member ? [{ ...p, member: p.member }] : []));
  const names = shortNames(people.map((p) => memberName(p.member, s.members)));
  return people.map(({ member, rows }, i) => {
    const status = statusOn(s, member.id, day);
    return {
      member,
      name: names[i] ?? member.name,
      away: status && !WORKING_STATUSES.includes(status) ? status : null,
      title: rows.find((r) => r.ticket && r.state !== "done")?.title ?? null,
    };
  });
}
