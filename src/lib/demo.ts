import type { DatabaseSync } from "node:sqlite";
import { addDays, dayRange, fromDay, today, weekday, weekStart } from "./dates";
import { upsert } from "./db";
import type { Issue, PresenceEntry, PullRequest, Sprint, Transition } from "./types";

/** Invented team with 90-odd days of history, ending today. Deterministic apart from the date. */
export function seedDemo(d: DatabaseSync) {
  let s = 20260;
  const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;

  const people = [
    // name, role, login, days per point, review days, home-days per week
    ["Alex Moran", "Backend", "alexm", 0.75, 0.8, 1],
    ["Dana Okafor", "Full stack", "danaok", 0.65, 0.6, 2],
    ["Eli Novak", "Frontend", "elinovak", 0.95, 1.6, 2],
    ["Maya Lindqvist", "Mobile", "mlindq", 0.8, 1.1, 3],
    ["Noor Haddad", "Platform", "noorh", 1.05, 0.9, 1],
    ["Sam Whitlock", "Junior, frontend", "samwh", 1.5, 2.3, 0],
  ] as const;
  const now = today();
  const start = addDays(weekStart(now, 1), -98);
  const horizon = addDays(weekStart(now, 1), 27);

  upsert(
    d,
    "member",
    ["id"],
    people.map((p, i) => ({
      id: i + 1,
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
    people.flatMap((p, i) => [
      { source: "jira", id: `demo-${i + 1}`, name: p[0] },
      { source: "github", id: p[2], name: p[2] },
    ]),
  );

  const off = new Map<string, PresenceEntry["status"]>();
  const block = (m: number, from: string, n: number, st: PresenceEntry["status"]) => {
    for (const x of dayRange(from, addDays(from, n - 1))) off.set(`${m}:${x}`, st);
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

  const presence: PresenceEntry[] = [];
  for (const day of dayRange(start, horizon)) {
    if ([0, 6].includes(weekday(day))) continue;
    people.forEach((p, i) => {
      const o = off.get(`${i + 1}:${day}`);
      if (o) presence.push({ memberId: i + 1, day, status: o });
      else if (day <= now) presence.push({ memberId: i + 1, day, status: rnd() < p[5] / 5 ? "remote" : "office" });
    });
  }
  upsert(d, "presence", ["memberId", "day"], presence);

  const sprints: Sprint[] = [];
  for (let n = 0; n < 9; n++) {
    const a = addDays(start, n * 14),
      b = addDays(a, 13);
    sprints.push({
      id: n + 1,
      name: `Sprint ${n + 21}`,
      state: b < now ? "closed" : a > now ? "future" : "active",
      startAt: fromDay(a).toISOString(),
      endAt: fromDay(b).toISOString(),
    });
  }
  upsert(d, "sprint", ["id"], sprints);
  const sprintOf = (t: number) => sprints.find((x) => t < Date.parse(x.endAt!) + 864e5)?.id ?? null;

  const verbs = ["Add", "Fix", "Refactor", "Speed up", "Migrate", "Handle errors in"];
  const things = [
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
  ];
  const isOff = (m: number, t: number) => {
    const x = new Date(t),
      day = addDays(
        now,
        Math.round((new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime() - fromDay(now).getTime()) / 864e5),
      );
    return [0, 6].includes(x.getDay()) || off.has(`${m}:${day}`);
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
  const nowMs = Date.now(),
    iso = (t: number) => new Date(t).toISOString();
  const issues: Issue[] = [],
    transitions: Transition[] = [],
    pulls: PullRequest[] = [];
  let key = 400,
    pr = 1100;

  people.forEach((p, i) => {
    const m = i + 1;
    let t = fromDay(start).getTime() + 9 * 36e5;
    while (true) {
      const points = pick([1, 2, 2, 3, 3, 5, 5, 8]);
      const begin = work(m, t, 0.05 + rnd() * 0.3);
      if (begin >= nowMs) break;
      const opened = work(m, begin, points * p[3] * (0.55 + rnd() * 0.9));
      const reviewed = work(m, opened, p[4] * (0.15 + rnd() * 0.5));
      const merged = work(m, reviewed, p[4] * (0.2 + rnd() * 0.9));
      const done = merged + 18e5,
        k = `ORB-${++key}`;
      const status = done < nowMs ? "Done" : opened < nowMs ? "In Review" : "In Progress";
      issues.push({
        key: k,
        summary: `${pick(verbs)} ${pick(things)}`,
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
      transitions.push({ issueKey: k, at: iso(begin), from: "To Do", to: "In Progress" });
      if (opened < nowMs) {
        transitions.push({ issueKey: k, at: iso(opened + 6e5), from: "In Progress", to: "In Review" });
        const repo = pick(["orbit/api", "orbit/web"]),
          number = ++pr;
        if (rnd() < 0.92)
          pulls.push({
            id: `${repo}#${number}`,
            repo,
            number,
            title: `${k} ${issues.at(-1)!.summary}`,
            author: p[2],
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
      if (done < nowMs) transitions.push({ issueKey: k, at: iso(done), from: "In Review", to: "Done" });
      t = opened; // next task starts while this one is in review
    }
  });
  const next = sprints.find((x) => x.state === "future");
  [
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
  ].forEach(([m, points]) => {
    const k = `ORB-${++key}`;
    issues.push({
      key: k,
      summary: `${pick(verbs)} ${pick(things)}`,
      type: "Story",
      status: "To Do",
      statusCategory: "todo",
      assigneeId: m ? `demo-${m}` : null,
      points: points!,
      createdAt: iso(nowMs - rnd() * 6 * 864e5),
      resolvedAt: null,
      sprintId: next?.id ?? null,
      url: `https://example.atlassian.net/browse/${k}`,
    });
  });
  upsert(d, "issue", ["key"], issues);
  upsert(d, "transition", ["issueKey", "at", "from", "to"], transitions);
  upsert(d, "pull", ["id"], pulls);
}
