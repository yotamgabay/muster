import { addDays, dayRange, toDay } from "./dates";
import { dist, isAuthor, loginKey, workingDaysBetween } from "./metrics";
import type { PullActivity, PullRequest, ReviewFigures, ReviewState, ReviewTotals, Snapshot } from "./types";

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

/**
 * Review figures per active member with a GitHub login, in name order. Days are local "YYYY-MM-DD", inclusive.
 * Pull requests without activity are ignored; members without a row still count for the others.
 */
export function reviewFigures(s: Snapshot, activity: PullActivity[], start: string, end: string): ReviewFigures[] {
  const inRange = (t: number) => {
    const day = toDay(new Date(t));
    return day >= start && day <= end;
  };

  const byId = new Map(s.pulls.map((p) => [p.id, p]));
  const items: Item[] = activity.flatMap((a) => {
    const p = byId.get(a.pullId);
    if (!p) return [];
    const closedAt = p.mergedAt ?? p.closedAt;
    const draftClosed = p.draft && !p.mergedAt;
    return [{ p, a, key: loginKey(p.author), closed: closedAt ? ms(closedAt) : null, counted: !draftClosed }];
  });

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
      addHours(item, hours, m.id);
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

  /** Walks one pull request's events in time order and adds its working hours to the three buckets. */
  function addHours(item: Item, hours: ReviewFigures["hours"], memberId: number) {
    const { a, p, key } = item;
    if (item.closed === null) return;
    const from = ms(a.readyAt ?? p.createdAt);
    const to = item.closed;
    if (!(to > from)) return;

    const events: Event[] = [
      ...a.requests.map((r) => ({ at: ms(r.at), type: "request" as const })),
      ...a.reviews.filter((r) => loginKey(r.author) !== key).map((r) => ({ at: ms(r.at), type: r.state })),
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

    const inside = (t: number) => t >= from && t <= to;
    const points = [from, to, ...events.map((e) => e.at), ...failing.flat()].filter(inside).sort((x, y) => x - y);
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
      const bucket = checking ? "checks" : state;
      hours[bucket] += workingDaysBetween(s, memberId, iso(x), iso(y)) * 24;
    }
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

/** Works out the period for the review panel. Sprints without both dates are ignored. */
export function reviewPeriods(s: Snapshot, now: Date): ReviewPeriods {
  const today = toDay(now);
  const closed = s.sprints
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
  // The pull requests stored were fetched by the last GitHub sync, so that sync's window is what they cover.
  const synced = s.settings.githubSyncedDays;
  const resync = synced !== undefined && synced < s.settings.historyDays;
  const oldest = addDays(today, 1 - Math.min(s.settings.historyDays, synced ?? s.settings.historyDays));
  return {
    sprint: sprint?.name ?? null,
    start,
    end,
    before,
    comparable: before.start >= oldest,
    partial: start < oldest,
    ...(resync ? { resync: true } : {}),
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
