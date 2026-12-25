import { addDays, dayRange, toDay, weekday, weekStart } from "./dates";
import type {
  Dist,
  Issue,
  IssueFlow,
  Member,
  MemberStats,
  PresenceCount,
  PresenceStatus,
  PullRequest,
  SizeRow,
  Snapshot,
  Transition,
  WeekPoint,
} from "./types";
import { PRESENCE, WORKING_STATUSES } from "./types";

/* ---------- calendar ---------- */

interface DayInfo {
  next: number;
  key: string;
  dow: number;
}
interface Calendar {
  workWeek: Set<number>;
  holidays: Set<string>;
  off: Map<number, Set<string>>;
  /** keyed by local midnight in ms */
  days: Map<number, DayInfo>;
}
const calendars = new WeakMap<Snapshot, Calendar>();

/** Indexed once per snapshot; a snapshot is treated as immutable. */
function calendar(s: Snapshot): Calendar {
  let c = calendars.get(s);
  if (c) return c;
  const off = new Map<number, Set<string>>();
  for (const p of s.presence) {
    if (WORKING_STATUSES.includes(p.status)) continue;
    let days = off.get(p.memberId);
    if (!days) off.set(p.memberId, (days = new Set()));
    days.add(p.day);
  }
  c = { workWeek: new Set(s.settings.workWeek), holidays: new Set(s.holidays.map((h) => h.day)), off, days: new Map() };
  calendars.set(s, c);
  return c;
}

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
  const i = (sorted.length - 1) * q,
    lo = Math.floor(i),
    hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}

export function dist(values: (number | null)[]): Dist {
  const v = values.filter((x): x is number => x !== null).sort((a, b) => a - b);
  return v.length
    ? { n: v.length, median: quantile(v, 0.5), p85: quantile(v, 0.85) }
    : { n: 0, median: null, p85: null };
}

/* ---------- flows ---------- */

const norm = (v: string) => v.trim().toLowerCase();
const statusSet = (names: string[]) => new Set(names.map(norm));

export function isDoneIssue(s: Snapshot, issue: Issue): boolean {
  return issue.statusCategory === "done" || s.settings.doneStatuses.some((x) => norm(x) === norm(issue.status));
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

/** One entry per issue that ever entered a dev status, or finished. */
export function issueFlows(s: Snapshot, now: Date = new Date()): IssueFlow[] {
  const dev = statusSet(s.settings.devStatuses),
    review = statusSet(s.settings.reviewStatuses),
    done = statusSet(s.settings.doneStatuses);
  const history = groupBy<Transition>(s.transitions, (t) => t.issueKey);
  const linked = groupBy<PullRequest>(
    s.pulls.filter((p) => p.mergedAt || !p.closedAt), // closed without merging is ignored
    (p) => p.issueKey?.toUpperCase() ?? null,
  );
  const members = new Map(s.members.filter((m) => m.jiraAccountId).map((m) => [m.jiraAccountId!, m.id]));
  const nowIso = now.toISOString();
  const out: IssueFlow[] = [];

  for (const issue of s.issues) {
    const moves = [...(history.get(issue.key) ?? [])].sort((a, b) => byTime(a.at, b.at));
    const isDone = isDoneIssue(s, issue);
    const devStartedAt = moves.find((t) => dev.has(norm(t.to)))?.at ?? null;
    let doneAt: string | null = null;
    if (isDone) {
      // "Done -> Closed" is not finishing again, so only moves from outside the done statuses count.
      doneAt =
        moves.findLast((t) => done.has(norm(t.to)) && !done.has(norm(t.from)))?.at ??
        moves.findLast((t) => done.has(norm(t.to)))?.at ??
        issue.resolvedAt;
    }
    if (!devStartedAt && !doneAt) continue;

    const memberId = (issue.assigneeId && members.get(issue.assigneeId)) || null;
    const days = (from: string, to: string) =>
      byTime(from, to) > 0 ? null : workingDaysBetween(s, memberId, from, to);

    const pulls = [...(linked.get(issue.key.toUpperCase()) ?? [])].sort((a, b) => byTime(a.createdAt, b.createdAt));
    const merged = pulls.filter((p) => p.mergedAt);
    const lastMerged = [...merged].sort((a, b) => byTime(a.mergedAt!, b.mergedAt!)).at(-1) ?? null;
    const reviewAt =
      moves.find((t) => review.has(norm(t.to)) && (!devStartedAt || byTime(t.at, devStartedAt) >= 0))?.at ?? null;

    let devDays: number | null = null,
      reviewDays: number | null = null;
    const opened = pulls[0]?.createdAt ?? reviewAt;
    if (devStartedAt && opened) devDays = days(devStartedAt, opened);
    if (pulls.length) {
      if (lastMerged) reviewDays = days(merged[0]!.createdAt, lastMerged.mergedAt!);
    } else if (reviewAt && doneAt) reviewDays = days(reviewAt, doneAt);

    const status = norm(issue.status);
    const active = !isDone && devStartedAt !== null && (dev.has(status) || review.has(status));
    out.push({
      issue,
      memberId,
      pull: lastMerged ?? pulls.at(-1) ?? null,
      devStartedAt,
      doneAt,
      devDays,
      reviewDays,
      cycleDays: devStartedAt && doneAt ? days(devStartedAt, doneAt) : null,
      ageDays: active ? workingDaysBetween(s, memberId, devStartedAt, nowIso) : null,
    });
  }
  return out;
}

/**
 * Work that has been in progress longer than 85% of similar finished work: the same estimate when
 * at least 3 of those are finished, else everything finished. Furthest past the limit first.
 */
export function overdue(s: Snapshot, flows: IssueFlow[], today: string): { flow: IssueFlow; usual: number }[] {
  const from = addDays(today, -(Math.max(1, s.settings.historyDays) - 1));
  const finished = finishedIn(flows, from, today);
  const any = dist(finished.map((f) => f.cycleDays));
  const limits = new Map<number | null, number | null>();
  const limit = (points: number | null) => {
    if (!limits.has(points)) {
      const same =
        points === null ? null : dist(finished.filter((f) => f.issue.points === points).map((f) => f.cycleDays));
      limits.set(points, same && same.n >= 3 ? same.p85 : any.n >= 5 ? any.p85 : null);
    }
    return limits.get(points)!;
  };
  const active = new Set(s.members.filter((m) => m.active).map((m) => m.id));
  return flows
    .flatMap((flow) => {
      const usual = limit(flow.issue.points);
      return flow.ageDays !== null &&
        flow.memberId !== null &&
        active.has(flow.memberId) &&
        usual !== null &&
        flow.ageDays > usual
        ? [{ flow, usual }]
        : [];
    })
    .sort((a, b) => b.flow.ageDays! - b.usual - (a.flow.ageDays! - a.usual));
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

const sumPoints = (flows: IssueFlow[]) => flows.reduce((n, f) => n + (f.issue.points ?? 0), 0);
const activeMembers = (s: Snapshot): Member[] => s.members.filter((m) => m.active);

/** Earliest day with any trace of the person: presence, Jira work or a pull request. */
export function firstSeen(s: Snapshot, memberId: number, flows: IssueFlow[]): string | null {
  const login = s.members.find((m) => m.id === memberId)?.githubLogin?.toLowerCase();
  let first: string | null = null;
  const see = (day: string) => {
    if (!first || day < first) first = day;
  };
  for (const p of s.presence) if (p.memberId === memberId) see(p.day);
  for (const f of flows) if (f.memberId === memberId) see(toDay(new Date((f.devStartedAt ?? f.doneAt)!)));
  if (login) for (const p of s.pulls) if (p.author.toLowerCase() === login) see(toDay(new Date(p.createdAt)));
  return first;
}

/** Inclusive days. Only work finished in the range counts; inProgress is current. One entry per active member. */
export function memberStats(s: Snapshot, start: string, end: string, now: Date = new Date()): MemberStats[] {
  const flows = issueFlows(s, now);
  const finished = finishedIn(flows, start, end);
  const todayDay = toDay(now);
  const elapsed = dayRange(start, end < todayDay ? end : todayDay);

  return activeMembers(s).map((m) => {
    const mine = finished.filter((f) => f.memberId === m.id);
    const login = m.githubLogin?.toLowerCase();
    const pulls = login
      ? s.pulls.filter((p) => {
          if (!p.mergedAt || p.author.toLowerCase() !== login) return false;
          const day = toDay(new Date(p.mergedAt));
          return day >= start && day <= end;
        })
      : [];
    // Days before someone joined must not dilute their rate.
    const seen = firstSeen(s, m.id, flows);
    const availableDays = elapsed.filter((d) => (!seen || d >= seen) && isWorkingDay(s, m.id, d)).length;
    const donePoints = sumPoints(mine);
    const estimated = mine.filter((f) => f.issue.points !== null).length;
    return {
      memberId: m.id,
      doneIssues: mine.length,
      donePoints,
      dev: dist(mine.map((f) => f.devDays)),
      review: dist(mine.map((f) => f.reviewDays)),
      cycle: dist(mine.map((f) => f.cycleDays)),
      firstReview: dist(
        pulls.map((p) => (p.firstReviewAt ? workingDaysBetween(s, m.id, p.createdAt, p.firstReviewAt) : null)),
      ),
      mergedPulls: pulls.length,
      medianPullSize: dist(pulls.map((p) => p.additions + p.deletions)).median,
      availableDays,
      pointsPerDay: estimated >= 3 && availableDays >= 5 ? donePoints / availableDays : null,
      inProgress: flows
        .filter((f) => f.memberId === m.id && f.ageDays !== null)
        .sort((a, b) => b.ageDays! - a.ageDays!),
    };
  });
}

export function presenceCounts(s: Snapshot, start: string, end: string): PresenceCount[] {
  const working = dayRange(start, end).filter((d) => isWorkingDay(s, null, d));
  const todayDay = toDay(new Date());
  const marks = new Map<string, PresenceStatus>(s.presence.map((p) => [`${p.memberId}:${p.day}`, p.status]));
  return activeMembers(s).map((m) => {
    const counts = Object.fromEntries(PRESENCE.map((p) => [p, 0])) as Record<PresenceStatus, number>;
    let unmarked = 0;
    for (const day of working) {
      const status = marks.get(`${m.id}:${day}`);
      if (status) counts[status]++;
      else if (day <= todayDay) unmarked++;
    }
    return { memberId: m.id, counts, unmarked, workingDays: working.length };
  });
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
  const out: WeekPoint[] = [];
  for (let w = weekStart(start, first); w <= end; w = addDays(w, 7)) {
    const flows = weeks.get(w) ?? [];
    out.push({
      weekStart: w,
      issues: flows.length,
      points: sumPoints(flows),
      medianCycle: dist(flows.map((f) => f.cycleDays)).median,
    });
  }
  return out;
}

export function sizeTable(s: Snapshot, start: string, end: string, memberId?: number): SizeRow[] {
  const sizes = new Map<number, (number | null)[]>();
  for (const f of finishedIn(issueFlows(s), start, end, memberId)) {
    const p = f.issue.points;
    if (p === null) continue;
    const g = sizes.get(p);
    if (g) g.push(f.cycleDays);
    else sizes.set(p, [f.cycleDays]);
  }
  return [...sizes].sort((a, b) => a[0] - b[0]).map(([points, cycles]) => ({ points, cycle: dist(cycles) }));
}
