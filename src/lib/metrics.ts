import { addDays, dayRange, toDay, weekday, weekStart } from "./dates";
import type {
  Dist,
  Issue,
  IssueFlow,
  Member,
  MemberStats,
  PresenceCount,
  PresenceStatus,
  PullActivity,
  PullRequest,
  Settings,
  SizeRow,
  Snapshot,
  Transition,
  WeekPoint,
} from "./types";
import { WORKING_STATUSES } from "./types";

/* ---------- calendar ---------- */

interface DayInfo {
  next: number;
  key: string;
  dow: number;
}
interface Calendar {
  workWeek: Set<number>;
  holidays: Set<string>;
  marks: Map<number, Map<string, PresenceStatus>>;
  /** Days each member is not available: marked with a status that is not a working one. */
  off: Map<number, Set<string>>;
  /** keyed by local midnight in ms */
  days: Map<number, DayInfo>;
}
const calendars = new WeakMap<Snapshot, Calendar>();

/** Indexed once per snapshot; a snapshot is treated as immutable. */
function calendar(s: Snapshot): Calendar {
  const cached = calendars.get(s);
  if (cached) return cached;
  const c: Calendar = {
    workWeek: new Set(s.settings.workWeek),
    holidays: new Set(s.holidays.map((h) => h.day)),
    marks: new Map(),
    off: new Map(),
    days: new Map(),
  };
  for (const { memberId, day, status } of s.presence) {
    let marks = c.marks.get(memberId);
    if (!marks) {
      marks = new Map();
      c.marks.set(memberId, marks);
    }
    marks.set(day, status);
    if (WORKING_STATUSES.includes(status)) continue;
    let off = c.off.get(memberId);
    if (!off) {
      off = new Set();
      c.off.set(memberId, off);
    }
    off.add(day);
  }
  calendars.set(s, c);
  return c;
}

/** What the member is marked as on that day, or null. */
export function statusOn(s: Snapshot, memberId: number, day: string): PresenceStatus | null {
  return calendar(s).marks.get(memberId)?.get(day) ?? null;
}

/** Days of Jira history that are really stored: a widened Settings window only counts once a sync has run. */
export const jiraDays = (s: Pick<Settings, "historyDays" | "jiraSyncedDays">) =>
  Math.min(s.historyDays, s.jiraSyncedDays ?? s.historyDays);

/** A team working day (work week, not a holiday) that the member, if given, has not taken off. */
export function isWorkingDay(s: Snapshot, memberId: number | null, day: string): boolean {
  const c = calendar(s);
  return c.workWeek.has(weekday(day)) && !c.holidays.has(day) && !(memberId !== null && c.off.get(memberId)?.has(day));
}

/** A person's working days (fractional, 1 = one full calendar day that was a working day for them) between two instants. memberId null = no personal days off applied. */
export function workingDaysBetween(s: Snapshot, memberId: number | null, from: string, to: string): number {
  const a = Date.parse(from),
    b = Date.parse(to);
  if (!(b > a)) return 0;
  const c = calendar(s);
  const off = memberId === null ? undefined : c.off.get(memberId);
  const first = new Date(a);
  let start = new Date(first.getFullYear(), first.getMonth(), first.getDate()).getTime();
  let total = 0;
  while (start < b) {
    let info = c.days.get(start);
    if (!info) {
      const d = new Date(start);
      info = {
        next: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(),
        key: toDay(d),
        dow: d.getDay(),
      };
      c.days.set(start, info);
    }
    if (c.workWeek.has(info.dow) && !c.holidays.has(info.key) && !off?.has(info.key)) {
      // Divide by the real length so 23 and 25 hour days still count as one.
      total += (Math.min(b, info.next) - Math.max(a, start)) / (info.next - start);
    }
    start = info.next;
  }
  return total;
}

/* ---------- small statistics ---------- */

/** Linear interpolation between closest ranks; `sorted` must be non-empty and ascending. */
export function quantile(sorted: number[], q: number): number {
  const i = (sorted.length - 1) * q;
  const below = sorted[Math.floor(i)];
  const above = sorted[Math.ceil(i)];
  if (below === undefined || above === undefined) throw new RangeError("quantile of an empty list");
  return below + (above - below) * (i - Math.floor(i));
}

export function dist(values: (number | null)[]): Dist {
  const v = values.filter((x): x is number => x !== null).sort((a, b) => a - b);
  return v.length
    ? { n: v.length, median: quantile(v, 0.5), p85: quantile(v, 0.85) }
    : { n: 0, median: null, p85: null };
}

/* ---------- sizing: what a ticket is measured in ---------- */

/** points = story points; days = the team's own estimate in working days; tickets = plain counts. */
export type Unit = "points" | "days" | "tickets";
export interface Sizing {
  unit: Unit;
  /** The size of one ticket in `unit`, or null when it has none. Tickets always count 1. */
  of: (issue: Issue) => number | null;
}

const sizings = new WeakMap<Issue[], { field: string | null; out: Sizing }>();

/**
 * How the team's work is measured. With an estimate field picked, never points: days when any ticket has an estimate,
 * else counts. Without one, points when any ticket has points, else counts. Indexed once per list of issues.
 */
export function sizing(s: Pick<Snapshot, "issues" | "settings">): Sizing {
  const field = s.settings.estimateField?.id ?? null;
  const cached = sizings.get(s.issues);
  if (cached && cached.field === field) return cached.out;
  let out: Sizing;
  if (field !== null) {
    out = s.issues.some((i) => typeof i.estimate === "number")
      ? { unit: "days", of: (i) => i.estimate ?? null }
      : { unit: "tickets", of: () => 1 };
  } else {
    out = s.issues.some((i) => typeof i.points === "number")
      ? { unit: "points", of: (i) => i.points ?? null }
      : { unit: "tickets", of: () => 1 };
  }
  sizings.set(s.issues, { field, out });
  return out;
}

/** The same data with story points removed, so sizing counts estimated days or tickets. */
export const withoutPoints = (s: Snapshot): Snapshot => ({
  ...s,
  issues: s.issues.map((i) => ({ ...i, points: null })),
});

const rounded = (n: number) => Math.round(n * 10) / 10;
/** A size in words that match its unit: "1 point", "2.5 estimated days", "3 tickets". */
export function amount(n: number, unit: Unit): string {
  const v = rounded(n);
  const one = v === 1;
  const num = String(v);
  if (unit === "points") return `${num} ${one ? "point" : "points"}`;
  if (unit === "days") return `${num} estimated ${one ? "day" : "days"}`;
  return `${num} ${one ? "ticket" : "tickets"}`;
}

/* ---------- people and pull requests ---------- */

/** GitHub logins are compared without regard to case. */
export const loginKey = (login: string) => login.toLowerCase();
export const isAuthor = (m: Member, p: PullRequest) =>
  !!m.githubLogin && loginKey(p.author) === loginKey(m.githubLogin);

/** When the review clock starts: the first time it was ready for review, else when it was opened. */
export function clockStart(p: PullRequest, a: PullActivity): string {
  // Activity stored before firstReadyAt existed has only the last ready; null is a real answer, so no `??` here.
  const first = a.firstReadyAt !== undefined ? a.firstReadyAt : a.readyAt;
  return first ?? p.createdAt;
}

/**
 * A pull request's review clock: from the clock start to the first review by someone else after that,
 * or null. Earlier reviews, such as on a draft, do not count.
 */
export function reviewClock(p: PullRequest, a: PullActivity): { from: string; firstAt: string | null } {
  const from = clockStart(p, a);
  let firstAt: string | null = null;
  for (const r of a.reviews) {
    if (loginKey(r.author) === loginKey(p.author) || Date.parse(r.at) < Date.parse(from)) continue;
    if (firstAt === null || Date.parse(r.at) < Date.parse(firstAt)) firstAt = r.at;
  }
  return { from, firstAt };
}

/* ---------- flows ---------- */

const norm = (v: string) => v.trim().toLowerCase();
const statusSet = (names: string[]) => new Set(names.map(norm));

export function isDoneIssue(s: Pick<Snapshot, "settings">, issue: Issue): boolean {
  return issue.statusCategory === "done" || s.settings.doneStatuses.some((x) => norm(x) === norm(issue.status));
}

export function isReviewIssue(s: Snapshot, issue: Issue): boolean {
  return statusSet(s.settings.reviewStatuses).has(norm(issue.status));
}

/** Unfinished tickets under way in a status that no stage lists, with how many tickets sit in each. */
export function unlistedStatuses(s: Pick<Snapshot, "issues" | "settings">): { status: string; tickets: number }[] {
  const listed = statusSet([
    ...s.settings.devStatuses,
    ...s.settings.reviewStatuses,
    ...s.settings.doneStatuses,
    ...s.settings.blockedStatuses,
  ]);
  const found = new Map<string, { status: string; tickets: number }>();
  for (const issue of s.issues) {
    const key = norm(issue.status);
    if (issue.statusCategory !== "doing" || !key || listed.has(key) || isDoneIssue(s, issue)) continue;
    const g = found.get(key);
    if (g) g.tickets++;
    else found.set(key, { status: issue.status.trim(), tickets: 1 });
  }
  return [...found.values()].sort((a, b) => a.status.localeCompare(b.status));
}

function groupBy<T>(items: T[], key: (item: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const g = out.get(k);
    if (g) g.push(item);
    else out.set(k, [item]);
  }
  return out;
}

const byTime = (a: string, b: string) => Date.parse(a) - Date.parse(b);

type MergedPull = PullRequest & { mergedAt: string };
const isMerged = (p: PullRequest): p is MergedPull => !!p.mergedAt;

interface FlowIndex {
  dev: Set<string>;
  review: Set<string>;
  done: Set<string>;
  blocked: Set<string>;
  /** Ids of the sprints running now. */
  running: Set<number>;
  history: Map<string, Transition[]>;
  /** Pull requests per upper-cased issue key. Ones closed without merging are ignored. */
  pulls: Map<string, PullRequest[]>;
  /** Jira account id -> member id */
  members: Map<string, number>;
}

function indexFlows(s: Snapshot): FlowIndex {
  return {
    dev: statusSet(s.settings.devStatuses),
    review: statusSet(s.settings.reviewStatuses),
    done: statusSet(s.settings.doneStatuses),
    blocked: statusSet(s.settings.blockedStatuses),
    running: new Set(s.sprints.filter((x) => x.state === "active").map((x) => x.id)),
    history: groupBy(s.transitions, (t) => t.issueKey),
    pulls: groupBy(
      s.pulls.filter((p) => p.mergedAt || !p.closedAt),
      (p) => p.issueKey?.toUpperCase() ?? null,
    ),
    members: new Map(s.members.flatMap((m) => (m.jiraAccountId ? [[m.jiraAccountId, m.id] as const] : []))),
  };
}

/** When a finished issue was last finished. "Done -> Closed" is not finishing again. */
function finishedAt(moves: Transition[], done: Set<string>, resolvedAt: string | null): string | null {
  const finishing = moves.findLast((t) => done.has(norm(t.to)) && !done.has(norm(t.from)));
  return finishing?.at ?? moves.findLast((t) => done.has(norm(t.to)))?.at ?? resolvedAt;
}

/** The part of a flow that does not change with time. */
interface Settled {
  flow: Omit<IssueFlow, "ageDays">;
  /** Set while the work is under way: blocked, or started, not done, and in a dev or review status. */
  underWaySince: string | null;
}

/** The move into the trailing run of blocked statuses. The latest move when its name is not listed (renamed since), or the creation time without moves. */
function blockedRunStart(moves: Transition[], blocked: Set<string>, createdAt: string): string {
  let since = moves.at(-1)?.at ?? createdAt;
  for (const t of [...moves].reverse()) {
    if (!blocked.has(norm(t.to))) break;
    since = t.at;
  }
  return since;
}

/** null for issues never started or under way, that are not finished, and are not blocked. */
function settle(s: Snapshot, ix: FlowIndex, issue: Issue): Settled | null {
  const moves = [...(ix.history.get(issue.key) ?? [])].sort((a, b) => byTime(a.at, b.at));
  const isDone = isDoneIssue(s, issue);
  const status = norm(issue.status);
  const works = (name: string) => ix.dev.has(norm(name)) || ix.review.has(norm(name));
  const first = moves[0];
  // Jira records no move for the status a ticket was created in.
  const devStartedAt = ix.dev.has(first ? norm(first.from) : status)
    ? issue.createdAt
    : (moves.find((t) => ix.dev.has(norm(t.to)))?.at ?? null);
  // Review is work too, also when development was skipped. The last fallback covers a renamed or created-in status.
  const startedAt =
    devStartedAt ??
    (first && works(first.from) ? issue.createdAt : (moves.find((t) => works(t.to))?.at ?? null)) ??
    (works(status) ? (moves.at(-1)?.at ?? issue.createdAt) : null);
  const doneAt = isDone ? finishedAt(moves, ix.done, issue.resolvedAt) : null;
  // Waiting counts as work only when it was started or sits in a running sprint: a never-started backlog ticket does not.
  const inRunningSprint = issue.sprintId !== null && ix.running.has(issue.sprintId);
  const blockedSince =
    !isDone && ix.blocked.has(status) && (startedAt !== null || inRunningSprint)
      ? blockedRunStart(moves, ix.blocked, issue.createdAt)
      : null;
  if (!startedAt && !doneAt && !blockedSince) return null;

  const memberId = (issue.assigneeId ? ix.members.get(issue.assigneeId) : null) ?? null;
  const days = (from: string, to: string) => (byTime(from, to) > 0 ? null : workingDaysBetween(s, memberId, from, to));

  const pulls = [...(ix.pulls.get(issue.key.toUpperCase()) ?? [])].sort((a, b) => byTime(a.createdAt, b.createdAt));
  const merged = pulls.filter(isMerged);
  const lastMerged = [...merged].sort((a, b) => byTime(a.mergedAt, b.mergedAt)).at(-1) ?? null;
  const reviewAt =
    moves.find((t) => ix.review.has(norm(t.to)) && (!devStartedAt || byTime(t.at, devStartedAt) >= 0))?.at ?? null;

  // Development is over when a pull request is first ready for review: draft days are still development.
  const ready = pulls.filter((p) => !p.neverReady).map((p) => p.clockFrom ?? p.createdAt);
  ready.sort(byTime);
  const handedOver = pulls.length ? (ready[0] ?? null) : reviewAt;
  // With pull requests linked they alone time the review; the Jira statuses are the fallback.
  const reviewStarts = merged.map((p) => p.clockFrom ?? p.createdAt).sort(byTime);
  const [reviewFrom, reviewTo] = pulls.length ? [reviewStarts[0], lastMerged?.mergedAt] : [reviewAt, doneAt];

  // Blocked wins over dev and review, so a status listed in two of them still shows as blocked.
  let underWaySince: string | null = null;
  if (blockedSince) underWaySince = startedAt ?? blockedSince;
  else if (!isDone && (ix.dev.has(status) || ix.review.has(status))) underWaySince = startedAt;
  return {
    flow: {
      issue,
      memberId,
      pull: lastMerged ?? pulls.at(-1) ?? null,
      devStartedAt,
      doneAt,
      blockedSince,
      devDays: devStartedAt && handedOver ? days(devStartedAt, handedOver) : null,
      reviewDays: reviewFrom && reviewTo ? days(reviewFrom, reviewTo) : null,
      cycleDays: devStartedAt && doneAt ? days(devStartedAt, doneAt) : null,
    },
    underWaySince,
  };
}

const settledFlows = new WeakMap<Snapshot, Settled[]>();

/** One entry per issue that was ever started or under way, or finished. */
export function issueFlows(s: Snapshot, now: Date = new Date()): IssueFlow[] {
  let settled = settledFlows.get(s);
  if (!settled) {
    const ix = indexFlows(s);
    settled = s.issues.flatMap((issue) => settle(s, ix, issue) ?? []);
    settledFlows.set(s, settled);
  }
  const nowIso = now.toISOString();
  return settled.map(({ flow, underWaySince }) => ({
    ...flow,
    ageDays: underWaySince ? workingDaysBetween(s, flow.memberId, underWaySince, nowIso) : null,
  }));
}

/** A flow that is under way. */
export type ActiveFlow = IssueFlow & { ageDays: number };
export const isUnderWay = (f: IssueFlow): f is ActiveFlow => f.ageDays !== null;

/**
 * The time 85% of similar finished work stayed within, and how many finished tasks that rests on: the same
 * estimate when at least 3 of those are finished, else everything finished when there are at least 5.
 */
export function usualDays(
  s: Snapshot,
  flows: IssueFlow[],
  today: string,
): (issue: Issue) => { usual: number | null; n: number } {
  const from = addDays(today, -(Math.max(1, jiraDays(s.settings)) - 1));
  const finished = finishedIn(flows, from, today);
  const everything = dist(finished.map((f) => f.cycleDays));
  const sz = sizing(s);
  const limits = new Map<number | null, { usual: number | null; n: number }>();
  return (issue) => {
    const size = sz.of(issue);
    const known = limits.get(size);
    if (known) return known;
    const same = size === null ? null : dist(finished.filter((f) => sz.of(f.issue) === size).map((f) => f.cycleDays));
    let out = { usual: everything.n >= 5 ? everything.p85 : null, n: everything.n };
    if (same && same.n >= 3) out = { usual: same.p85, n: same.n };
    if (out.usual === null) out = { usual: null, n: 0 };
    limits.set(size, out);
    return out;
  };
}

/** Work that has been in progress longer than its usual limit. Furthest past the limit first. Blocked work is not slow. */
export function overdue(
  s: Snapshot,
  flows: IssueFlow[],
  today: string,
): { flow: ActiveFlow & { memberId: number }; usual: number }[] {
  const limit = usualDays(s, flows, today);
  const active = new Set(activeMembers(s).map((m) => m.id));
  return flows
    .filter(isUnderWay)
    .filter((flow) => flow.blockedSince === null)
    .flatMap((flow) => {
      const { memberId } = flow;
      const usual = limit(flow.issue).usual;
      return memberId !== null && active.has(memberId) && usual !== null && flow.ageDays > usual
        ? [{ flow: { ...flow, memberId }, usual }]
        : [];
    })
    .sort((a, b) => b.flow.ageDays - b.usual - (a.flow.ageDays - a.usual));
}

/** Flows finished on a local day inside the inclusive range. */
function finishedIn(
  flows: IssueFlow[],
  start: string,
  end: string,
  memberId?: number,
): (IssueFlow & { doneDay: string })[] {
  const out: (IssueFlow & { doneDay: string })[] = [];
  for (const f of flows) {
    if (!f.doneAt || (memberId !== undefined && f.memberId !== memberId)) continue;
    const doneDay = toDay(new Date(f.doneAt));
    if (doneDay >= start && doneDay <= end) out.push({ ...f, doneDay });
  }
  return out;
}

/** The total size of the flows in the team's unit: points, estimated days, or the number of tickets. */
const sumPoints = (flows: IssueFlow[], sz: Sizing) => flows.reduce((n, f) => n + (sz.of(f.issue) ?? 0), 0);
const activeMembers = (s: Snapshot): Member[] => s.members.filter((m) => m.active);

/** Earliest day with any trace of the person: presence, Jira work or a pull request. */
export function firstSeen(s: Snapshot, memberId: number, flows: IssueFlow[]): string | null {
  let first: string | null = null;
  const see = (day: string) => {
    if (!first || day < first) first = day;
  };
  for (const day of calendar(s).marks.get(memberId)?.keys() ?? []) see(day);
  for (const f of flows) {
    const at = f.devStartedAt ?? f.doneAt;
    if (f.memberId === memberId && at) see(toDay(new Date(at)));
  }
  const member = s.members.find((m) => m.id === memberId);
  if (member) for (const p of s.pulls) if (isAuthor(member, p)) see(toDay(new Date(p.createdAt)));
  return first;
}

/**
 * Inclusive days. Only work finished in the range counts; inProgress is current. One entry per active member.
 * First review is measured from the review clock in `activity`; a pull request without activity has none.
 */
export function memberStats(
  s: Snapshot,
  start: string,
  end: string,
  now: Date = new Date(),
  activity: PullActivity[] = [],
): MemberStats[] {
  const flows = issueFlows(s, now);
  const finished = finishedIn(flows, start, end);
  const todayDay = toDay(now);
  const elapsed = dayRange(start, end < todayDay ? end : todayDay);
  const byPull = new Map(activity.map((a) => [a.pullId, a]));
  const sz = sizing(s);

  return activeMembers(s).map((m) => {
    const mine = finished.filter((f) => f.memberId === m.id);
    const pulls = s.pulls.filter((p) => {
      if (!isMerged(p) || !isAuthor(m, p)) return false;
      const day = toDay(new Date(p.mergedAt));
      return day >= start && day <= end;
    });
    // Days before someone joined must not dilute their rate.
    const seen = firstSeen(s, m.id, flows);
    const availableDays = elapsed.filter((d) => (!seen || d >= seen) && isWorkingDay(s, m.id, d)).length;
    const donePoints = sumPoints(mine, sz);
    const estimated = mine.filter((f) => sz.of(f.issue) !== null).length;
    return {
      memberId: m.id,
      doneIssues: mine.length,
      donePoints,
      dev: dist(mine.map((f) => f.devDays)),
      review: dist(mine.map((f) => f.reviewDays)),
      cycle: dist(mine.map((f) => f.cycleDays)),
      firstReview: dist(
        pulls.map((p) => {
          const a = byPull.get(p.id);
          if (!a) return null;
          const { from, firstAt } = reviewClock(p, a);
          return firstAt ? workingDaysBetween(s, m.id, from, firstAt) : null;
        }),
      ),
      mergedPulls: m.githubLogin ? pulls.length : null,
      readPulls: pulls.filter((p) => byPull.has(p.id)).length,
      medianPullSize: dist(pulls.map((p) => p.additions + p.deletions)).median,
      availableDays,
      pointsPerDay: estimated >= 3 && availableDays >= 5 ? donePoints / availableDays : null,
      inProgress: flows
        .filter(isUnderWay)
        .filter((f) => f.memberId === m.id)
        .sort((a, b) => b.ageDays - a.ageDays),
    };
  });
}

/**
 * Working days each ticket spent in progress and in review, from its status changes only. Every stretch counts, so a
 * ticket that went back and forth adds up. Before the first move it sits in the status it was moved from, from
 * creation. Blocked time is not counted. A stretch still open ends now unless the ticket is done.
 */
export function statusDays(
  s: Snapshot,
  issues: Issue[],
  now: Date = new Date(),
): Map<string, { progress: number; review: number }> {
  const dev = statusSet(s.settings.devStatuses);
  const review = statusSet(s.settings.reviewStatuses);
  const blocked = statusSet(s.settings.blockedStatuses);
  const members = new Map(s.members.flatMap((m) => (m.jiraAccountId ? [[m.jiraAccountId, m.id] as const] : [])));
  const history = groupBy(s.transitions, (t) => t.issueKey);
  const nowIso = now.toISOString();
  const out = new Map<string, { progress: number; review: number }>();
  for (const issue of issues) {
    const moves = [...(history.get(issue.key) ?? [])].sort((a, b) => byTime(a.at, b.at));
    const memberId = (issue.assigneeId ? members.get(issue.assigneeId) : null) ?? null;
    const total = { progress: 0, review: 0 };
    const count = (status: string, from: string, to: string) => {
      const key = norm(status);
      if (blocked.has(key)) return;
      if (dev.has(key)) total.progress += workingDaysBetween(s, memberId, from, to);
      else if (review.has(key)) total.review += workingDaysBetween(s, memberId, from, to);
    };
    const first = moves[0];
    let status = first ? first.from : issue.status;
    let since = issue.createdAt;
    for (const t of moves) {
      count(status, since, t.at);
      status = t.to;
      since = t.at;
    }
    if (!isDoneIssue(s, issue)) count(status, since, nowIso);
    out.set(issue.key, total);
  }
  return out;
}

/**
 * Days per status over the given team working days. A day without a mark counts as unmarked once
 * it has arrived.
 */
export function countStatuses(
  workingDays: string[],
  statusFor: (day: string) => PresenceStatus | null | undefined,
  today: string,
): { counts: Record<PresenceStatus, number>; unmarked: number } {
  const counts: Record<PresenceStatus, number> = { office: 0, remote: 0, vacation: 0, sick: 0, other: 0 };
  let unmarked = 0;
  for (const day of workingDays) {
    const status = statusFor(day);
    if (status) counts[status]++;
    else if (day <= today) unmarked++;
  }
  return { counts, unmarked };
}

export function presenceCounts(s: Snapshot, start: string, end: string): PresenceCount[] {
  const working = dayRange(start, end).filter((d) => isWorkingDay(s, null, d));
  const todayDay = toDay(new Date());
  return activeMembers(s).map((m) => ({
    memberId: m.id,
    ...countStatuses(working, (day) => statusOn(s, m.id, day), todayDay),
    workingDays: working.length,
  }));
}

/** First day of the working week: the one that follows the longest break. */
export function firstWorkday(workWeek: number[]): number {
  const set = new Set(workWeek);
  let best = Math.min(7, ...set) % 7,
    longest = 0;
  for (const d of [...set].sort((a, b) => a - b)) {
    let gap = 0;
    while (gap < 6 && !set.has((d + 6 - gap) % 7)) gap++;
    if (gap > longest) {
      best = d;
      longest = gap;
    }
  }
  return best;
}

export function weeklyTrend(s: Snapshot, start: string, end: string, memberId?: number): WeekPoint[] {
  const first = firstWorkday(s.settings.workWeek);
  const finished = finishedIn(issueFlows(s), start, end, memberId);
  const weeks = groupBy(finished, (f) => weekStart(f.doneDay, first));
  const sz = sizing(s);
  // Every caller's range ends today. Weeks wholly before the Jira history are unknown, not empty.
  const oldest = addDays(end, 1 - jiraDays(s.settings));
  const out: WeekPoint[] = [];
  for (let w = weekStart(start, first); w <= end; w = addDays(w, 7)) {
    if (addDays(w, 6) < oldest) continue;
    const flows = weeks.get(w) ?? [];
    out.push({
      weekStart: w,
      issues: flows.length,
      points: sumPoints(flows, sz),
      medianCycle: dist(flows.map((f) => f.cycleDays)).median,
    });
  }
  return out;
}

export function sizeTable(s: Snapshot, start: string, end: string, memberId?: number): SizeRow[] {
  const sz = sizing(s);
  // Counting tickets has no sizes to tell apart.
  if (sz.unit === "tickets") return [];
  const sizes = new Map<number, (number | null)[]>();
  for (const f of finishedIn(issueFlows(s), start, end, memberId)) {
    const p = sz.of(f.issue);
    if (p === null) continue;
    const g = sizes.get(p);
    if (g) g.push(f.cycleDays);
    else sizes.set(p, [f.cycleDays]);
  }
  return [...sizes].sort((a, b) => a[0] - b[0]).map(([points, cycles]) => ({ points, cycle: dist(cycles) }));
}
