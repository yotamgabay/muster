import { addDays, dayRange, toDay, weekStart } from "./dates";
import { memberName } from "./member-name";
import { clockStart, dist, isAuthor, loginKey, reviewClock, workingDaysBetween } from "./metrics";
import type {
  Dist,
  Issue,
  Member,
  PullActivity,
  PullRequest,
  ReviewFigures,
  ReviewState,
  ReviewTotals,
  Snapshot,
} from "./types";

/** One pull request with its activity. `key` is the author's login, lower-cased. */
interface Item {
  p: PullRequest;
  a: PullActivity;
  key: string;
  /** Merged, or else closed, time; null while open. */
  closed: number | null;
  /** False for a draft closed as a draft: those are not counted. */
  counted: boolean;
}
interface Req {
  item: Item;
  reviewer: string;
  at: number;
  removed: number | null;
}
interface Rev {
  item: Item;
  reviewer: string;
  at: number;
  state: ReviewState;
}
interface Com {
  item: Item;
  author: string;
  at: number;
}
type Event = { at: number; type: "request" | "commit" | "comment" | ReviewState };

const ms = (t: string) => Date.parse(t);
const iso = (t: number) => new Date(t).toISOString();

function group<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = m.get(k);
    if (list) list.push(x);
    else m.set(k, [x]);
  }
  return m;
}

/** The pull requests that have activity, with their closed time. */
function itemsOf(s: Snapshot, activity: PullActivity[]): Item[] {
  const byId = new Map(s.pulls.map((p) => [p.id, p]));
  return activity.flatMap((a) => {
    const p = byId.get(a.pullId);
    if (!p) return [];
    const closedAt = p.mergedAt ?? p.closedAt;
    const draftClosed = p.draft && !p.mergedAt;
    return [{ p, a, key: loginKey(p.author), closed: closedAt ? ms(closedAt) : null, counted: !draftClosed }];
  });
}

/** Pull requests of a period, and how many of them have no activity stored, so the figures cannot see them. */
export interface Coverage {
  total: number;
  unread: number;
}

/**
 * Coverage of the pull requests that `keep` accepts and that belong to the period: created by `end`, and still open
 * or merged or closed on or after `start`. Days are local "YYYY-MM-DD", inclusive.
 */
export function coverageOf(
  s: Snapshot,
  activity: PullActivity[],
  start: string,
  end: string,
  keep: (p: PullRequest) => boolean = () => true,
): Coverage {
  const read = new Set(activity.map((a) => a.pullId));
  const dayOf = (t: string) => toDay(new Date(t));
  let total = 0;
  let unread = 0;
  for (const p of s.pulls) {
    const closedAt = p.mergedAt ?? p.closedAt;
    const inPeriod = dayOf(p.createdAt) <= end && (closedAt === null || dayOf(closedAt) >= start);
    if (!inPeriod || !keep(p)) continue;
    total++;
    if (!read.has(p.id)) unread++;
  }
  return { total, unread };
}

/**
 * Coverage of the pull requests that the closing figures count: those closed in the period (or, with `merged`, merged
 * in it). Drafts closed unmerged are not counted, as in `itemsOf`. Days are local "YYYY-MM-DD", inclusive.
 */
export function closedCoverageOf(
  s: Snapshot,
  activity: PullActivity[],
  start: string,
  end: string,
  keep: (p: PullRequest) => boolean = () => true,
  merged = false,
): Coverage {
  const read = new Set(activity.map((a) => a.pullId));
  const dayOf = (t: string) => toDay(new Date(t));
  let total = 0;
  let unread = 0;
  for (const p of s.pulls) {
    if (!merged && p.draft && !p.mergedAt) continue;
    const at = merged ? p.mergedAt : (p.mergedAt ?? p.closedAt);
    if (!at || dayOf(at) < start || dayOf(at) > end || !keep(p)) continue;
    total++;
    if (!read.has(p.id)) unread++;
  }
  return { total, unread };
}

/** Every pull request of the period has no activity stored: the figures say there is no review data. */
export const allUnread = (c: Coverage) => c.total > 0 && c.unread === c.total;

/** Team pull requests: those of an active member with a GitHub login. */
export function teamPulls(s: Snapshot): (p: PullRequest) => boolean {
  const logins = new Set(s.members.flatMap((m) => (m.active && m.githubLogin ? [loginKey(m.githubLogin)] : [])));
  return (p) => logins.has(loginKey(p.author));
}

/**
 * Review figures per active member with a GitHub login, in name order. Days are local "YYYY-MM-DD", inclusive.
 * Pull requests without activity are ignored; members without a row still count for the others.
 */
export function reviewFigures(s: Snapshot, activity: PullActivity[], start: string, end: string): ReviewFigures[] {
  const inRange = (t: number) => {
    const day = toDay(new Date(t));
    return day >= start && day <= end;
  };

  const items = itemsOf(s, activity);

  const reqs: Req[] = items.flatMap((item) =>
    item.a.requests.map((r) => ({
      item,
      reviewer: loginKey(r.reviewer),
      at: ms(r.at),
      removed: r.removedAt ? ms(r.removedAt) : null,
    })),
  );
  const revs: Rev[] = items.flatMap((item) =>
    item.a.reviews.map((r) => ({ item, reviewer: loginKey(r.author), at: ms(r.at), state: r.state })),
  );
  const coms: Com[] = items.flatMap((item) =>
    item.a.comments.map((c) => ({ item, author: loginKey(c.author), at: ms(c.at) })),
  );
  const reqBy = group(reqs, (r) => r.reviewer);
  const revBy = group(revs, (r) => r.reviewer);
  const comBy = group(coms, (c) => c.author);
  const comOn = group(coms, (c) => c.item.key);
  const itemsBy = group(items, (i) => i.key);

  const members = s.members
    .flatMap((m) => (m.active && m.githubLogin ? [{ m, key: loginKey(m.githubLogin) }] : []))
    .sort((a, b) => a.m.name.localeCompare(b.m.name));

  return members.map(({ m, key }) => {
    // Reviews given: other people's pull requests reviewed in the range.
    const reviewsGiven = new Set(
      (revBy.get(key) ?? []).filter((r) => r.item.key !== key && inRange(r.at)).map((r) => r.item.p.id),
    ).size;

    // Requests to this person: response time, and unanswered ones.
    const response: (number | null)[] = [];
    let unanswered = 0;
    const revsOn = group(revBy.get(key) ?? [], (r) => r.item.p.id);
    const reqsOn = group(
      (reqBy.get(key) ?? []).filter((r) => r.item.key !== key),
      (r) => r.item.p.id,
    );
    for (const [pid, list] of reqsOn) {
      list.sort((a, b) => a.at - b.at);
      const times = (revsOn.get(pid) ?? []).map((r) => r.at).sort((a, b) => a - b);
      const counted: { req: Req; answer: number | null }[] = [];
      for (const r of list) {
        // Taken back before any review: dropped.
        if (r.removed !== null && !times.some((t) => t >= r.at && t < (r.removed ?? 0))) continue;
        // Asked again while an earlier request is still pending: the same request.
        const pending = counted.some(
          (q) => (q.req.removed === null || q.req.removed > r.at) && !times.some((t) => t >= q.req.at && t <= r.at),
        );
        if (pending) continue;
        counted.push({ req: r, answer: times.find((t) => t >= r.at) ?? null });
      }
      for (const { req, answer } of counted) {
        if (!inRange(req.at)) continue;
        if (answer !== null) response.push(workingDaysBetween(s, m.id, iso(req.at), iso(answer)) * 24);
        else if (req.item.counted && req.removed === null && req.item.closed !== null) unanswered++;
      }
    }

    // Comments: given on others' pull requests, received on their own.
    const commentsGiven = (comBy.get(key) ?? []).filter((c) => c.item.key !== key && inRange(c.at)).length;
    const commentsReceived = (comOn.get(key) ?? []).filter((c) => c.author !== key && inRange(c.at)).length;

    // Their pull requests closed in the range.
    const closedPulls = (itemsBy.get(key) ?? []).filter(
      (i) => isAuthor(m, i.p) && i.counted && i.closed !== null && inRange(i.closed),
    );
    const hours = { reviewer: 0, author: 0, checks: 0 };
    let checksKnown = 0;
    let rounds = 0;
    let pullsWithChanges = 0;
    for (const item of closedPulls) {
      const { a } = item;
      if (a.commits.some((c) => c.checks !== null)) checksKnown++;

      // Changes requested by others: a new round unless no commit came between two of them.
      const commitTimes = a.commits.map((c) => ms(c.at)).sort((x, y) => x - y);
      const changes = a.reviews
        .filter((r) => r.state === "changes" && loginKey(r.author) !== key)
        .map((r) => ms(r.at))
        .sort((x, y) => x - y);
      if (changes.length) pullsWithChanges++;
      let prev: number | null = null;
      for (const t of changes) {
        const before = prev;
        if (before === null || commitTimes.some((c) => c > before && c <= t)) rounds++;
        prev = t;
      }

      // Time from ready (or open) to close, by who the pull waited for.
      addHours(s, item, hours, m.id);
    }

    return {
      memberId: m.id,
      githubLogin: m.githubLogin ?? key,
      reviewsGiven,
      response: dist(response),
      responseHours: response.filter((x): x is number => x !== null),
      commentsGiven,
      commentsReceived,
      unanswered,
      closed: closedPulls.length,
      hours,
      checksKnown,
      rounds,
      pullsWithChanges,
    };
  });
}

/** Walks one pull request's events in time order and adds its working hours to the three buckets. */
function addHours(s: Snapshot, item: Item, hours: ReviewFigures["hours"], memberId: number) {
  const { a, p, key } = item;
  if (item.closed === null) return;
  const from = ms(clockStart(p, a));
  const to = item.closed;
  if (!(to > from)) return;

  const events: Event[] = [
    ...a.requests.map((r) => ({ at: ms(r.at), type: "request" as const })),
    ...a.reviews
      .filter((r) => loginKey(r.author) !== key && ms(r.at) >= from)
      .map((r) => ({ at: ms(r.at), type: r.state })),
    ...a.commits.map((c) => ({ at: ms(c.at), type: "commit" as const })),
    ...a.comments.filter((c) => loginKey(c.author) === key).map((c) => ({ at: ms(c.at), type: "comment" as const })),
  ].sort((x, y) => x.at - y.at);

  // Failing checks: from the failed commit's check time until the next commit.
  const commits = [...a.commits].sort((x, y) => ms(x.at) - ms(y.at));
  const failing: [number, number][] = [];
  commits.forEach((c, i) => {
    if (c.checks !== "failed" || !c.checkedAt) return;
    const following = commits[i + 1];
    const next = following ? ms(following.at) : to;
    failing.push([ms(c.checkedAt), next]);
  });

  // Draft stretches: the author's time, as long as no check is failing.
  const drafting = (a.redrafts ?? []).map((d): [number, number] => [ms(d.from), d.to ? ms(d.to) : to]);

  const inside = (t: number) => t >= from && t <= to;
  const points = [from, to, ...events.map((e) => e.at), ...failing.flat(), ...drafting.flat()]
    .filter(inside)
    .sort((x, y) => x - y);
  const cuts = [...new Set(points)];

  let state: "reviewer" | "author" = "reviewer";
  let approved = false;
  let ei = 0;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const x = cuts[i];
    const y = cuts[i + 1];
    if (x === undefined || y === undefined) continue;
    let e = events[ei];
    while (e && e.at <= x) {
      ei++;
      if (e.type === "request") {
        state = "reviewer";
        approved = false;
      } else if (e.type === "commit" || e.type === "comment") {
        if (!approved) state = "reviewer";
      } else {
        state = "author";
        if (e.type === "approved") approved = true;
        if (e.type === "changes") approved = false;
      }
      e = events[ei];
    }
    const checking = failing.some(([a0, b0]) => a0 <= x && y <= b0);
    const drafted = drafting.some(([a0, b0]) => a0 <= x && y <= b0);
    const bucket = checking ? "checks" : drafted ? "author" : state;
    hours[bucket] += workingDaysBetween(s, memberId, iso(x), iso(y)) * 24;
  }
}

/** Days shown for the figures: the last 30 days, or the sprint that ended most recently within them. */
const PERIOD_DAYS = 30;

export interface ReviewPeriods {
  /** Name of the sprint the figures are for; null for the last 30 days. */
  sprint: string | null;
  start: string;
  end: string;
  /** The earlier period to compare with: the sprint before, else the same number of days just before. */
  before: { start: string; end: string; sprint: string | null };
  /** False when the earlier period starts before the history kept in settings. */
  comparable: boolean;
  /** True when the current period starts before the history kept, so its figures are cut off. */
  partial: boolean;
  /** True when the last GitHub sync reached less far back than the setting, so a sync would fill the gap. */
  resync?: boolean;
}

/** The earlier of two days (YYYY-MM-DD strings sort by date). */
function earlier(a: string, b: string): string {
  if (a <= b) return a;
  return b;
}

/** Closed sprints with both dates, latest end first. Sprints without both dates are ignored. */
function closedSprints(s: Snapshot, today: string): { name: string; start: string; end: string }[] {
  return s.sprints
    .flatMap((x) => {
      if (x.state !== "closed" || !x.startAt || !x.endAt) return [];
      // A sprint closed early ends when it was completed, and never after today:
      // data synced before completion dates were kept has none.
      const planned = toDay(new Date(x.endAt));
      const done = x.completedAt ? toDay(new Date(x.completedAt)) : planned;
      const end = [planned, done, today].reduce(earlier);
      const startDay = toDay(new Date(x.startAt));
      return [{ name: x.name, start: earlier(startDay, end), end }];
    })
    .sort((a, b) => b.end.localeCompare(a.end));
}

/** Whether the figures can be compared with the earlier period, and whether the history kept cuts them off. */
function coverage(
  s: Snapshot,
  today: string,
  start: string,
  beforeStart: string,
): Pick<ReviewPeriods, "comparable" | "partial" | "resync"> {
  const synced = s.settings.githubSyncedDays;
  const resync = synced !== undefined && synced < s.settings.historyDays;
  const oldest = addDays(today, 1 - Math.min(s.settings.historyDays, synced ?? s.settings.historyDays));
  return {
    comparable: beforeStart >= oldest,
    partial: start < oldest,
    ...(resync ? { resync: true } : {}),
  };
}

/** Works out the period for the review panel. Sprints without both dates are ignored. */
export function reviewPeriods(s: Snapshot, now: Date): ReviewPeriods {
  const today = toDay(now);
  const closed = closedSprints(s, today);

  const windowStart = addDays(today, 1 - PERIOD_DAYS);
  const latest = closed[0];
  const sprint = latest && latest.end >= windowStart ? latest : null;

  let start: string;
  let end: string;
  let before: ReviewPeriods["before"];
  if (sprint) {
    start = sprint.start;
    end = sprint.end;
    const prev = closed.find((x) => x.start < start && x.end <= start);
    if (prev) {
      // Capped so the two periods never share a day.
      const cap = addDays(start, -1);
      let prevEnd = prev.end;
      if (cap < prevEnd) prevEnd = cap;
      before = { start: prev.start, end: prevEnd, sprint: prev.name };
    } else {
      const length = Math.max(1, dayRange(start, end).length);
      const beforeEnd = addDays(start, -1);
      before = { start: addDays(beforeEnd, 1 - length), end: beforeEnd, sprint: null };
    }
  } else {
    start = windowStart;
    end = today;
    before = {
      start: addDays(start, -PERIOD_DAYS),
      end: addDays(start, -1),
      sprint: null,
    };
  }
  return {
    sprint: sprint?.name ?? null,
    start,
    end,
    before,
    ...coverage(s, today, start, before.start),
  };
}

/** The keys of the review page's period picker. */
export type PeriodKey = "sprint" | "last" | "30" | "90";

/** Equal days just before `start`, as many as `days`. */
function equalBefore(start: string, days: number): { start: string; end: string } {
  const end = addDays(start, -1);
  return { start: addDays(end, 1 - days), end };
}

/**
 * The period for the review page. "sprint": the active sprint so far, against the same number of days from the
 * latest closed sprint's start. "last": the latest closed sprint, against the one before. "30" and "90": days ending
 * today, against the same number of days before. A missing sprint, or an unknown key, gives "30".
 */
export function pickPeriod(s: Snapshot, now: Date, key: PeriodKey): ReviewPeriods & { key: PeriodKey } {
  const today = toDay(now);
  const closed = closedSprints(s, today);
  const latest = closed[0];
  const active = s.sprints.find((x) => x.state === "active" && x.startAt);

  if (key === "sprint" && active?.startAt) {
    const start = earlier(toDay(new Date(active.startAt)), today);
    const length = Math.max(1, dayRange(start, today).length);
    const before: ReviewPeriods["before"] = latest
      ? {
          start: latest.start,
          end: [addDays(latest.start, length - 1), latest.end, addDays(start, -1)].reduce(earlier),
          sprint: latest.name,
        }
      : { ...equalBefore(start, length), sprint: null };
    return {
      sprint: active.name,
      start,
      end: today,
      before,
      ...coverage(s, today, start, before.start),
      key: "sprint",
    };
  }

  if (key === "last" && latest) {
    const { start, end } = latest;
    const prev = closed.find((x) => x.start < start && x.end <= start);
    const before: ReviewPeriods["before"] = prev
      ? { start: prev.start, end: earlier(prev.end, addDays(start, -1)), sprint: prev.name }
      : { ...equalBefore(start, Math.max(1, dayRange(start, end).length)), sprint: null };
    return { sprint: latest.name, start, end, before, ...coverage(s, today, start, before.start), key: "last" };
  }

  const days = key === "90" ? 90 : 30;
  const start = addDays(today, 1 - days);
  const before = { ...equalBefore(start, days), sprint: null };
  return {
    sprint: null,
    start,
    end: today,
    before,
    ...coverage(s, today, start, before.start),
    key: days === 90 ? "90" : "30",
  };
}

/** One team's figures: every count and hour summed, and the median taken over all the answers, not of the medians. */
export function teamFigures(rows: ReviewFigures[]): ReviewTotals {
  const sum = (f: (r: ReviewFigures) => number) => rows.reduce((n, r) => n + f(r), 0);
  const responseHours = rows.flatMap((r) => r.responseHours);
  return {
    reviewsGiven: sum((r) => r.reviewsGiven),
    response: dist(responseHours),
    responseHours,
    commentsGiven: sum((r) => r.commentsGiven),
    commentsReceived: sum((r) => r.commentsReceived),
    unanswered: sum((r) => r.unanswered),
    closed: sum((r) => r.closed),
    hours: {
      reviewer: sum((r) => r.hours.reviewer),
      author: sum((r) => r.hours.author),
      checks: sum((r) => r.hours.checks),
    },
    checksKnown: sum((r) => r.checksKnown),
    rounds: sum((r) => r.rounds),
    pullsWithChanges: sum((r) => r.pullsWithChanges),
  };
}

/* ---------- the Reviews page ---------- */

export interface WeekReview {
  weekStart: string;
  /** Hours from ready to the first review by someone else, for pull requests reviewed that week. */
  firstReview: Dist;
  /** Hours from ready to merge, for pull requests merged that week. */
  merge: Dist;
}

export interface ReviewGrid {
  /** Team members whose pull requests were reviewed in the range, in name order: the rows. */
  authors: { memberId: number; name: string }[];
  /** Team members who reviewed them, in name order: the columns. */
  reviewers: { memberId: number; name: string }[];
  /** Distinct pull requests per author (row) and reviewer (column). Self-reviews are ignored. */
  cells: number[][];
  /** Per author: pull requests reviewed by someone outside the team. */
  others: number[];
  /** Per author: distinct pull requests reviewed in the range. */
  totals: number[];
  /** Per author: the one reviewer's member id when there are at least 3 pull requests and only one reviewer on them. */
  alone: (number | null)[];
}

export interface SizeBucket {
  label: string;
  /** Median hours from ready to merge. */
  median: number | null;
  n: number;
}

export interface SlowPull {
  pull: PullRequest;
  /** Working hours from ready (or open) to closed. */
  hours: number;
  merged: boolean;
  /** What held it most. */
  reason: "reviewer" | "author" | "checks";
  reasonHours: number;
  authorName: string;
  /** The ticket, when its key is in the synced Jira data. */
  issue: Issue | null;
}

export interface ReviewPage {
  speed: { firstReview: Dist; merge: Dist };
  weekly: WeekReview[];
  grid: ReviewGrid;
  sizes: SizeBucket[];
  slowest: SlowPull[];
}

/** Pull request size in lines (additions + deletions) with the label of each bucket, upper limit included. */
const SIZES: [string, number][] = [
  ["100 lines or fewer", 100],
  ["101 to 400 lines", 400],
  ["401 to 1,000 lines", 1000],
  ["More than 1,000 lines", Number.POSITIVE_INFINITY],
];

/** One team pull request (its author is an active member with a login) with the hours the page needs. */
interface TeamPull {
  item: Item;
  m: Member;
  firstAt: string | null;
  firstHours: number;
  mergeHours: number;
}

/**
 * The Reviews page figures for a range. Team pull requests are those of an active member with a GitHub login,
 * except drafts closed unmerged. Hours are working hours of the author. Days are local "YYYY-MM-DD", inclusive.
 */
export function reviewPage(
  s: Snapshot,
  activity: PullActivity[],
  start: string,
  end: string,
  now: Date = new Date(),
): ReviewPage {
  const inRange = (t: string) => {
    const day = toDay(new Date(t));
    return day >= start && day <= end;
  };
  const byLogin = new Map(
    s.members.flatMap((m) => (m.active && m.githubLogin ? [[loginKey(m.githubLogin), m] as const] : [])),
  );
  const hours = (m: Member, from: string, to: string) => workingDaysBetween(s, m.id, from, to) * 24;

  const team: TeamPull[] = itemsOf(s, activity).flatMap((item) => {
    const m = byLogin.get(item.key);
    if (!m || !item.counted) return [];
    const { from, firstAt } = reviewClock(item.p, item.a);
    return [
      {
        item,
        m,
        firstAt,
        firstHours: firstAt ? hours(m, from, firstAt) : 0,
        mergeHours: item.p.mergedAt ? hours(m, from, item.p.mergedAt) : 0,
      },
    ];
  });

  // Speed: the first review in the range, and the merges in the range.
  const speed = {
    firstReview: dist(team.filter((t) => t.firstAt && inRange(t.firstAt)).map((t) => t.firstHours)),
    merge: dist(team.filter((t) => t.item.p.mergedAt && inRange(t.item.p.mergedAt)).map((t) => t.mergeHours)),
  };

  // Weekly: as many weeks as the period spans, from 8 to 13, none before the history kept.
  const first = s.settings.workWeek[0] ?? 1;
  const lastWeek = weekStart(end, first);
  let span = 0;
  for (let w = weekStart(start, first); w <= lastWeek; w = addDays(w, 7)) span++;
  const count = Math.min(13, Math.max(8, span));
  const kept = Math.min(s.settings.historyDays, s.settings.githubSyncedDays ?? s.settings.historyDays);
  const oldest = addDays(toDay(now), 1 - kept);
  const weekly: WeekReview[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const w = addDays(lastWeek, -7 * i);
    if (addDays(w, 6) < oldest) continue;
    const inWeek = (t: string | null) => {
      if (!t) return false;
      const day = toDay(new Date(t));
      return day >= w && day <= addDays(w, 6) && day <= end;
    };
    weekly.push({
      weekStart: w,
      firstReview: dist(team.filter((t) => inWeek(t.firstAt)).map((t) => t.firstHours)),
      merge: dist(team.filter((t) => inWeek(t.item.p.mergedAt)).map((t) => t.mergeHours)),
    });
  }

  // Grid: who reviewed whose pull requests in the range.
  const reviewed: { author: Member; keys: Set<string>; item: Item }[] = [];
  for (const t of team) {
    const keys = new Set<string>();
    for (const r of t.item.a.reviews) {
      const k = loginKey(r.author);
      if (k !== t.item.key && inRange(r.at)) keys.add(k);
    }
    if (keys.size) reviewed.push({ author: t.m, keys, item: t.item });
  }
  const byName = (a: Member, b: Member) => a.name.localeCompare(b.name);
  const authors = [...new Map(reviewed.map((r) => [r.author.id, r.author] as const)).values()].sort(byName);
  const reviewers = [
    ...new Map(
      reviewed.flatMap((r) =>
        [...r.keys].flatMap((k) => {
          const m = byLogin.get(k);
          return m ? [[m.id, m] as const] : [];
        }),
      ),
    ).values(),
  ].sort(byName);
  const reviewerIndex = new Map(reviewers.map((m, i) => [m.id, i] as const));
  const rows = authors.map((author) => ({
    author,
    cells: reviewers.map(() => 0),
    outside: 0,
    total: 0,
    who: new Set<string>(),
  }));
  for (const { author, keys } of reviewed) {
    const row = rows.find((x) => x.author.id === author.id);
    if (!row) continue;
    row.total++;
    let outside = false;
    for (const k of keys) {
      row.who.add(k);
      const r = byLogin.get(k);
      if (!r) {
        outside = true;
        continue;
      }
      const j = reviewerIndex.get(r.id);
      if (j !== undefined && r.id !== author.id) row.cells[j] = (row.cells[j] ?? 0) + 1;
    }
    if (outside) row.outside++;
  }

  const grid: ReviewGrid = {
    authors: authors.map((m) => ({ memberId: m.id, name: memberName(m, s.members) })),
    reviewers: reviewers.map((m) => ({ memberId: m.id, name: memberName(m, s.members) })),
    cells: rows.map((r) => r.cells),
    others: rows.map((r) => r.outside),
    totals: rows.map((r) => r.total),
    alone: rows.map((r) => {
      if (r.total < 3 || r.who.size !== 1) return null;
      const [only] = r.who;
      const m = only === undefined ? undefined : byLogin.get(only);
      return m ? m.id : null;
    }),
  };

  // Sizes: merged in the range, by lines changed.
  const bucketOf = (lines: number) =>
    Math.max(
      0,
      SIZES.findIndex(([, max]) => lines <= max),
    );
  const merged = team
    .filter((t) => t.item.p.mergedAt && inRange(t.item.p.mergedAt))
    .map((t) => ({ bucket: bucketOf(t.item.p.additions + t.item.p.deletions), hours: t.mergeHours }));
  const sizes: SizeBucket[] = SIZES.map(([label], b) => {
    const d = dist(merged.filter((x) => x.bucket === b).map((x) => x.hours));
    return { label, median: d.median, n: d.n };
  });

  // Slowest: closed in the range, longest from ready to close first.
  const slowest: SlowPull[] = team
    .flatMap((t) => {
      if (t.item.closed === null || !inRange(iso(t.item.closed))) return [];
      const buckets = { reviewer: 0, author: 0, checks: 0 };
      addHours(s, t.item, buckets, t.m.id);
      const reason = (["reviewer", "author", "checks"] as const).reduce((a, b) => (buckets[b] > buckets[a] ? b : a));
      const key = t.item.p.issueKey?.toUpperCase();
      return [
        {
          pull: t.item.p,
          hours: buckets.reviewer + buckets.author + buckets.checks,
          merged: !!t.item.p.mergedAt,
          reason,
          reasonHours: buckets[reason],
          authorName: memberName(t.m, s.members),
          issue: key ? (s.issues.find((i) => i.key.toUpperCase() === key) ?? null) : null,
        },
      ];
    })
    .sort((a, b) => b.hours - a.hours)
    .slice(0, 5);

  return { speed, weekly, grid, sizes, slowest };
}
