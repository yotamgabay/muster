import type { DatabaseSync } from "node:sqlite";
import { addDays, dayRange, fromDay, toDay, today, weekday, weekStart } from "./dates";
import { upsert } from "./db";
import type {
  EpicTicket,
  Issue,
  PresenceEntry,
  PresenceStatus,
  PullActivity,
  PullRequest,
  Sprint,
  Transition,
} from "./types";

/* name, role, login, days per point, review days, home-days per week */
const PEOPLE = [
  ["Alex Moran", "Backend", "alexm", 0.75, 0.8, 1],
  ["Dana Okafor", "Full stack", "danaok", 0.65, 0.6, 2],
  ["Eli Novak", "Frontend", "elinovak", 0.95, 1.6, 2],
  ["Maya Lindqvist", "Mobile", "mlindq", 0.8, 1.1, 3],
  ["Noor Haddad", "Platform", "noorh", 1.05, 0.9, 1],
  ["Sam Whitlock", "Junior, frontend", "samwh", 1.5, 2.3, 0],
] as const;

const VERBS = ["Add", "Fix", "Refactor", "Speed up", "Migrate", "Handle errors in"] as const;
const THINGS = [
  "invoice export",
  "login session refresh",
  "search filters",
  "push notification settings",
  "audit log",
  "role permissions",
  "file uploads",
  "onboarding checklist",
  "billing webhooks",
  "report scheduler",
  "address form",
  "rate limiter",
  "account deletion",
  "dark theme",
] as const;

/* member id (0 = unassigned), points: what is waiting for the next sprint */
const BACKLOG: [number, number][] = [
  [1, 8],
  [1, 5],
  [2, 5],
  [2, 3],
  [3, 8],
  [3, 5],
  [4, 5],
  [5, 3],
  [6, 5],
  [6, 5],
  [0, 3],
  [0, 5],
  [0, 2],
];

/** A small seeded generator, so the sample team is the same every time. */
function generator(seed: number) {
  let state = seed;
  const rnd = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const pick = <T>(a: readonly [T, ...T[]]): T => a[Math.floor(rnd() * a.length)] ?? a[0];
  return { rnd, pick };
}
type Random = ReturnType<typeof generator>;

/** Keyed "memberId:day". */
type DaysOff = Map<string, PresenceStatus>;

function seedPeople(d: DatabaseSync, base: number) {
  upsert(
    d,
    "member",
    ["id"],
    PEOPLE.map((p, i) => ({
      id: base + i + 1,
      name: p[0],
      role: p[1],
      focus: i === 0 ? 80 : 100,
      jiraAccountId: `demo-${i + 1}`,
      githubLogin: p[2],
      active: true,
    })),
  );
  upsert(
    d,
    "directory",
    ["source", "id"],
    PEOPLE.flatMap((p, i) => [
      { source: "jira", id: `demo-${i + 1}`, name: p[0] },
      { source: "github", id: p[2], name: p[2] },
    ]),
  );
}

function plannedDaysOff(now: string): DaysOff {
  const off: DaysOff = new Map();
  const block = (m: number, from: string, n: number, status: PresenceStatus) => {
    for (const day of dayRange(from, addDays(from, n - 1))) off.set(`${m}:${day}`, status);
  };
  const thisWeek = weekStart(now, 1);
  block(3, addDays(thisWeek, 7), 5, "vacation");
  block(5, addDays(thisWeek, 9), 3, "vacation");
  block(2, addDays(thisWeek, -35), 7, "vacation");
  block(4, addDays(thisWeek, -62), 5, "vacation");
  block(1, addDays(thisWeek, -20), 2, "sick");
  block(6, now, 1, "sick");
  block(5, addDays(thisWeek, -48), 3, "sick");
  block(6, addDays(thisWeek, -13), 1, "other");
  return off;
}

/** Office and home days up to today, plus the time off booked beyond it. */
function presenceFor(days: string[], now: string, off: DaysOff, { rnd }: Random, base: number): PresenceEntry[] {
  const out: PresenceEntry[] = [];
  for (const day of days) {
    if ([0, 6].includes(weekday(day))) continue;
    PEOPLE.forEach((p, i) => {
      const status = off.get(`${i + 1}:${day}`);
      if (status) out.push({ memberId: base + i + 1, day, status });
      else if (day <= now) out.push({ memberId: base + i + 1, day, status: rnd() < p[5] / 5 ? "remote" : "office" });
    });
  }
  return out;
}

/** Nine two-week sprints from `start`. */
function sprintsFrom(start: string, now: string): Sprint[] {
  return Array.from({ length: 9 }, (_, n) => {
    const a = addDays(start, n * 14);
    const b = addDays(a, 13);
    return {
      id: n + 1,
      name: `Sprint ${n + 21}`,
      state: b < now ? "closed" : a > now ? "future" : "active",
      startAt: fromDay(a).toISOString(),
      endAt: fromDay(b).toISOString(),
    };
  });
}

const iso = (t: number) => new Date(t).toISOString();

interface Work {
  issues: Issue[];
  transitions: Transition[];
  pulls: PullRequest[];
}

/** Each person takes one task after another from `start` until now. */
function history(start: string, off: DaysOff, sprints: Sprint[], { rnd, pick }: Random): Work {
  const isOff = (m: number, t: number) => {
    const at = new Date(t);
    return [0, 6].includes(at.getDay()) || off.has(`${m}:${toDay(at)}`);
  };
  /** Moves forward by `days` of working time for member m. */
  const work = (m: number, t: number, days: number) => {
    let left = days * 864e5;
    while (left > 0) {
      const step = Math.min(left, 36e5);
      t += step;
      if (!isOff(m, t)) left -= step;
    }
    return t;
  };
  const sprintOf = (t: number) => sprints.find((x) => x.endAt && t < Date.parse(x.endAt) + 864e5)?.id ?? null;
  const nowMs = Date.now();
  const out: Work = { issues: [], transitions: [], pulls: [] };
  let key = 400;
  let pr = 1100;

  PEOPLE.forEach(([, , login, daysPerPoint, reviewDays], i) => {
    const m = i + 1;
    let t = fromDay(start).getTime() + 9 * 36e5;
    while (true) {
      const points = pick([1, 2, 2, 3, 3, 5, 5, 8]);
      const begin = work(m, t, 0.05 + rnd() * 0.3);
      if (begin >= nowMs) break;
      const opened = work(m, begin, points * daysPerPoint * (0.55 + rnd() * 0.9));
      const reviewed = work(m, opened, reviewDays * (0.15 + rnd() * 0.5));
      const merged = work(m, reviewed, reviewDays * (0.2 + rnd() * 0.9));
      const done = merged + 18e5;
      const k = `ORB-${++key}`;
      const summary = `${pick(VERBS)} ${pick(THINGS)}`;
      let status = "In Progress";
      if (done < nowMs) status = "Done";
      else if (opened < nowMs) status = "In Review";
      out.issues.push({
        key: k,
        summary,
        type: rnd() < 0.2 ? "Bug" : "Story",
        status,
        statusCategory: status === "Done" ? "done" : "doing",
        assigneeId: `demo-${m}`,
        points: rnd() < 0.06 ? null : points,
        createdAt: iso(begin - (2 + rnd() * 9) * 864e5),
        resolvedAt: done < nowMs ? iso(done) : null,
        sprintId: sprintOf(Math.min(done, nowMs)),
        url: `https://example.atlassian.net/browse/${k}`,
      });
      out.transitions.push({ issueKey: k, at: iso(begin), from: "To Do", to: "In Progress" });
      if (opened < nowMs) {
        out.transitions.push({ issueKey: k, at: iso(opened + 6e5), from: "In Progress", to: "In Review" });
        const repo = pick(["orbit/api", "orbit/web"]);
        const number = ++pr;
        if (rnd() < 0.92)
          out.pulls.push({
            id: `${repo}#${number}`,
            repo,
            number,
            title: `${k} ${summary}`,
            author: login,
            createdAt: iso(opened),
            firstReviewAt: reviewed < nowMs ? iso(reviewed) : null,
            mergedAt: merged < nowMs ? iso(merged) : null,
            closedAt: merged < nowMs ? iso(merged) : null,
            additions: Math.round(points * (25 + rnd() * 70)),
            deletions: Math.round(points * rnd() * 35),
            draft: false,
            issueKey: k,
            url: `https://github.com/${repo}/pull/${number}`,
          });
      }
      if (done < nowMs) out.transitions.push({ issueKey: k, at: iso(done), from: "In Review", to: "Done" });
      t = opened; // next task starts while this one is in review
    }
  });
  return out;
}

/** Not started yet, numbered after the last issue worked on. */
function backlog(lastKey: number, sprintId: number | null, { rnd, pick }: Random): Issue[] {
  const nowMs = Date.now();
  return BACKLOG.map(([m, points], i) => {
    const k = `ORB-${lastKey + i + 1}`;
    return {
      key: k,
      summary: `${pick(VERBS)} ${pick(THINGS)}`,
      type: "Story",
      status: "To Do",
      statusCategory: "todo",
      assigneeId: m ? `demo-${m}` : null,
      points,
      createdAt: iso(nowMs - rnd() * 6 * 864e5),
      resolvedAt: null,
      sprintId,
      url: `https://example.atlassian.net/browse/${k}`,
    };
  });
}

/** Invented team with 90-odd days of history, ending today. Deterministic apart from the date. */
export function seedDemo(d: DatabaseSync) {
  const random = generator(20260);
  const now = today();
  const start = addDays(weekStart(now, 1), -98);
  const horizon = addDays(weekStart(now, 1), 27);
  const off = plannedDaysOff(now);
  // Above every member deleted before, so a page opened before a reseed never names a new sample person.
  const base = Number(d.prepare("SELECT MAX(id) AS m FROM member_gone").get()?.m ?? 0);

  seedPeople(d, base);
  upsert(d, "presence", ["memberId", "day"], presenceFor(dayRange(start, horizon), now, off, random, base));
  const sprints = sprintsFrom(start, now);
  upsert(d, "sprint", ["id"], sprints);

  const { issues, transitions, pulls } = history(start, off, sprints, random);
  const next = sprints.find((x) => x.state === "future")?.id ?? null;
  issues.push(...backlog(400 + issues.length, next, random));
  // A blocked task in the running sprint, so Today has something to show first. No random calls here.
  const nowMs = Date.now();
  const blockedKey = `ORB-${400 + issues.length + 1}`;
  const running = sprints.find((x) => x.state === "active")?.id ?? null;
  issues.push({
    key: blockedKey,
    summary: "Migrate payment provider keys",
    type: "Story",
    status: "Blocked",
    statusCategory: "doing",
    assigneeId: "demo-2",
    points: 3,
    createdAt: iso(nowMs - 9 * 864e5),
    resolvedAt: null,
    sprintId: running,
    url: `https://example.atlassian.net/browse/${blockedKey}`,
  });
  transitions.push(
    { issueKey: blockedKey, at: iso(nowMs - 6 * 864e5), from: "To Do", to: "In Progress" },
    { issueKey: blockedKey, at: iso(nowMs - 4 * 864e5), from: "In Progress", to: "Blocked" },
  );
  upsert(d, "issue", ["key"], issues);
  upsert(d, "transition", ["issueKey", "at", "from", "to"], transitions);
  upsert(d, "pull", ["id"], pulls);
}

const SAMPLE_FILES = [
  "src/billing/invoice.ts",
  "src/billing/payment-provider.ts",
  "src/search/query.ts",
  "src/search/index.ts",
  "src/mobile/onboarding.tsx",
  "src/api/routes.ts",
  "tests/checkout.test.ts",
];

/**
 * Review activity for the sample pull requests, read from their pull rows so older sample files get it too.
 * Its own generator: seedDemo's random calls and the pull rows stay as they were. The first review is at
 * firstReviewAt, and nothing happens after the merge or now.
 */
export function seedReviewActivity(d: DatabaseSync) {
  const { rnd, pick } = generator(20262);
  const nowMs = Date.now();
  const rows = d
    .prepare(
      "SELECT id, author, createdAt, firstReviewAt, mergedAt, additions, deletions FROM pull ORDER BY createdAt, id",
    )
    .all() as unknown as {
    id: string;
    author: string;
    createdAt: string;
    firstReviewAt: string | null;
    mergedAt: string | null;
    additions: number;
    deletions: number;
  }[];
  const out: PullActivity[] = rows.map((p, i) => {
    const others = PEOPLE.map((x) => x[2]).filter((l) => l.toLowerCase() !== p.author.toLowerCase());
    const first = pick(others as [string, ...string[]]);
    const second = pick(others.filter((l) => l !== first) as [string, ...string[]]);
    const created = Date.parse(p.createdAt);
    const end = p.mergedAt ? Date.parse(p.mergedAt) : nowMs;
    const fr = p.firstReviewAt ? Date.parse(p.firstReviewAt) : null;
    /** A time between two others, never after the end. */
    const between = (a: number, b: number, f: number) => Math.min(end, Math.round(a + (b - a) * f));

    const requests: PullActivity["requests"] = [];
    const reviews: PullActivity["reviews"] = [];
    const comments: PullActivity["comments"] = [];
    const commits: PullActivity["commits"] = [];

    // The first commit; sometimes its checks fail and the next commit passes.
    if (rnd() < 0.25) {
      commits.push({ at: iso(created), checks: "failed", checkedAt: iso(between(created, end, 0.02)) });
      const fix = between(created, fr ?? end, 0.6);
      commits.push({ at: iso(fix), checks: "passed", checkedAt: iso(between(fix, end, 0.02)) });
    } else {
      commits.push({ at: iso(created), checks: "passed", checkedAt: iso(between(created, end, 0.02)) });
    }

    if (fr !== null) {
      const asked = between(created, fr, 0.3 + rnd() * 0.3);
      requests.push({ reviewer: first, at: iso(asked), removedAt: null });
      // Asked again while the first request is still open: not a new request.
      if (rnd() < 0.3) requests.push({ reviewer: first, at: iso(between(asked, fr, 0.5)), removedAt: null });
      // A second reviewer who is asked and never answers; sometimes the request is taken back first.
      if (rnd() < 0.5) {
        const q = between(created, fr, 0.2 + rnd() * 0.2);
        requests.push({
          reviewer: second,
          at: iso(q),
          removedAt: rnd() < 0.5 ? iso(between(q, fr, 0.5)) : null,
        });
      }
      if (rnd() < 0.35) {
        // Changes requested, then a commit, then approval.
        reviews.push({ author: first, state: "changes", at: iso(fr) });
        const fixed = between(fr, end, 0.4);
        commits.push({ at: iso(fixed), checks: "passed", checkedAt: iso(between(fixed, end, 0.02)) });
        reviews.push({ author: first, state: "approved", at: iso(between(fixed, end, 0.5)) });
      } else if (rnd() < 0.3) {
        reviews.push({ author: first, state: "commented", at: iso(fr) });
        reviews.push({ author: first, state: "approved", at: iso(between(fr, end, 0.5)) });
      } else {
        reviews.push({ author: first, state: "approved", at: iso(fr) });
      }
      comments.push({ author: first, at: iso(fr), kind: "review" });
      if (rnd() < 0.5) comments.push({ author: p.author, at: iso(between(fr, end, 0.5)), kind: "review" });
      if (rnd() < 0.4) comments.push({ author: first, at: iso(between(fr, end, 0.8)), kind: "issue" });
    } else if (rnd() < 0.6) {
      requests.push({ reviewer: first, at: iso(between(created, end, 0.3)), removedAt: null });
    }

    return {
      pullId: p.id,
      readyAt: iso(created),
      requests,
      reviews,
      comments,
      // Six checks on each commit, one or two of them failing where the commit failed.
      commits: commits
        .sort((a, b) => a.at.localeCompare(b.at))
        .map((c) => {
          const failed = c.checks === "failed" ? 1 + (i % 2) : 0;
          return { ...c, runs: { passed: 6 - failed, failed, running: 0 } };
        }),
      // Three files that share the pull request's lines, largest first.
      files: [0.5, 0.3, 0.2].map((part, k) => ({
        path: SAMPLE_FILES[(i + k) % SAMPLE_FILES.length]!,
        lines: Math.floor((p.additions + p.deletions) * part),
      })),
    };
  });
  upsert(
    d,
    "pull_activity",
    ["pullId"],
    out.map((a) => ({ pullId: a.pullId, data: JSON.stringify(a) })),
  );
}

const SAMPLE_EPICS = [
  ["ORB-101", "Self-serve billing"],
  ["ORB-102", "Faster search"],
  ["ORB-103", "Mobile onboarding"],
] as const;

/**
 * Three invented epics. Their children are copies of the sample tickets that are not done, or were finished in the
 * last 45 days; every fourth ticket has no epic. Assigned by key number, so no random calls.
 */
export function seedEpics(d: DatabaseSync) {
  const cutoff = new Date(Date.now() - 45 * 864e5).toISOString();
  const rows = d
    .prepare(
      "SELECT key, summary, status, statusCategory, resolvedAt, url FROM issue WHERE statusCategory <> 'done' OR resolvedAt >= ? ORDER BY key",
    )
    .all(cutoff) as unknown as {
    key: string;
    summary: string;
    status: string;
    statusCategory: EpicTicket["statusCategory"];
    resolvedAt: string | null;
    url: string;
  }[];
  const tickets: EpicTicket[] = [];
  for (const r of rows) {
    const n = Number(r.key.split("-")[1]);
    if (n % 4 === 0) continue;
    tickets.push({
      key: r.key,
      epicKey: SAMPLE_EPICS[n % SAMPLE_EPICS.length]![0],
      summary: r.summary,
      status: r.status,
      statusCategory: r.statusCategory,
      finishedAt: r.resolvedAt,
      url: r.url,
    });
  }
  upsert(
    d,
    "epic",
    ["key"],
    SAMPLE_EPICS.map(([key, summary]) => ({
      key,
      summary,
      statusCategory: "doing",
      url: `https://example.atlassian.net/browse/${key}`,
    })),
  );
  upsert(d, "epic_ticket", ["key"], tickets);
  upsert(d, "setting", ["key"], [{ key: "epicsSynced", value: "true" }]);
}
