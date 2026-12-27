import { reviewFrom } from "@/components/source";
import { addDays, dayRange, toDay } from "./dates";
import {
  dist,
  firstSeen,
  isDoneIssue,
  isReviewIssue,
  issueFlows,
  isWorkingDay,
  memberStats,
  overdue,
  quantile,
  sizeTable,
} from "./metrics";
import type { Advice, Issue, IssueFlow, Member, MemberPlan, MemberStats, Snapshot, SprintPlan } from "./types";

const pts = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;
const days = (n: number) => `${n.toFixed(1)} working days`;
const list = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * 25th and 75th percentile of a member's points per available day over rolling two-week windows;
 * null under 4 usable windows. Single weeks swing too much: one long task makes a week read as zero.
 */
function pointsSpread(
  s: Snapshot,
  memberId: number,
  flows: IssueFlow[],
  from: string,
  todayDay: string,
): [number, number] | null {
  const points = new Map<string, number>();
  for (const f of flows) {
    if (f.memberId !== memberId || !f.doneAt) continue;
    const day = toDay(new Date(f.doneAt));
    points.set(day, (points.get(day) ?? 0) + (f.issue.points ?? 0));
  }
  const seen = firstSeen(s, memberId, flows);
  const rates: number[] = [];
  for (let w = seen && seen > from ? seen : from; addDays(w, 13) < todayDay; w = addDays(w, 7)) {
    const window = dayRange(w, addDays(w, 13));
    const available = window.filter((d) => isWorkingDay(s, memberId, d)).length;
    if (available >= 4) rates.push(window.reduce((n, d) => n + (points.get(d) ?? 0), 0) / available);
  }
  if (rates.length < 4) return null;
  rates.sort((a, b) => a - b);
  return [quantile(rates, 0.25), quantile(rates, 0.75)];
}

interface Team {
  snapshot: Snapshot;
  flows: IssueFlow[];
  stats: Map<number, MemberStats>;
  /** Points per available day across everyone with enough history; null when nobody has it. */
  rate: number | null;
  /** Open issues of the sprint being planned. */
  open: Issue[];
  /** Team working days of the sprint. */
  teamDays: string[];
  from: string;
  todayDay: string;
}

const sumPoints = (issues: Issue[]) => issues.reduce((n, i) => n + (i.points ?? 0), 0);

function planMember(team: Team, m: Member): MemberPlan {
  const { snapshot: s, teamDays } = team;
  const availableDays = teamDays.filter((d) => isWorkingDay(s, m.id, d)).length;
  const own = team.stats.get(m.id)?.pointsPerDay ?? null;
  let basis: MemberPlan["basis"] = "none";
  if (own !== null) basis = "own";
  else if (team.rate !== null) basis = "team";
  // Own history already reflects time spent away from sprint work; focus only adjusts the team average.
  const likely = own !== null ? own * availableDays : (team.rate ?? 0) * availableDays * (m.focus / 100);
  const spread = basis === "own" ? pointsSpread(s, m.id, team.flows, team.from, team.todayDay) : null;
  const low = spread ? spread[0] * availableDays : likely * 0.75;
  const high = spread ? spread[1] * availableDays : likely * 1.25;
  return {
    memberId: m.id,
    workingDays: teamDays.length,
    availableDays,
    low: Math.round(Math.min(low, likely)),
    likely: Math.round(likely),
    high: Math.round(Math.max(high, likely)),
    assigned: sumPoints(team.open.filter((i) => m.jiraAccountId && i.assigneeId === m.jiraAccountId)),
    basis,
  };
}

/** Plan for an inclusive day range. sprintId selects which issues count as already assigned. */
export function planSprint(
  s: Snapshot,
  opts: { start: string; end: string; sprintId: number | null },
  now: Date = new Date(),
): SprintPlan {
  // For a sprint already underway the plan still covers the whole range passed in, not just what is left.
  const { start, end, sprintId } = opts;
  const todayDay = toDay(now);
  const from = addDays(todayDay, -(Math.max(1, s.settings.historyDays) - 1));
  const active = s.members.filter((m) => m.active);
  const stats = memberStats(s, from, todayDay, now);
  const rated = stats.filter((x) => x.pointsPerDay !== null);
  const ratedDays = rated.reduce((n, x) => n + x.availableDays, 0);
  const team: Team = {
    snapshot: s,
    flows: issueFlows(s, now),
    stats: new Map(stats.map((x) => [x.memberId, x])),
    rate: ratedDays ? rated.reduce((n, x) => n + x.donePoints, 0) / ratedDays : null,
    open: sprintId === null ? [] : s.issues.filter((i) => i.sprintId === sprintId && !isDoneIssue(s, i)),
    teamDays: dayRange(start, end).filter((d) => isWorkingDay(s, null, d)),
    from,
    todayDay,
  };

  const members = active.map((m) => planMember(team, m));
  const accounts = new Set(active.map((m) => m.jiraAccountId).filter(Boolean));
  const total = (k: "low" | "likely" | "high" | "assigned") => members.reduce((n, m) => n + m[k], 0);
  const plan: Plan = {
    start,
    end,
    members,
    low: total("low"),
    likely: total("likely"),
    high: total("high"),
    assigned: total("assigned"),
    unassigned: sumPoints(team.open.filter((i) => !i.assigneeId || !accounts.has(i.assigneeId))),
  };

  return { ...plan, advice: advise(team, active, plan, sprintId !== null) };
}

/** What the Sprint page states about one person: plain figures, the same wording for everyone. */
export function loadFacts(m: MemberPlan, hasSprint: boolean): string {
  if (m.basis === "none") {
    return hasSprint && m.assigned > 0 ? `${m.assigned} assigned, no history yet` : "No history yet";
  }
  if (m.availableDays === 0) return m.assigned > 0 ? `Away, ${m.assigned} assigned` : "Away";
  const usual = m.basis === "own" ? `usually ${m.likely}` : `team average ${m.likely}`;
  if (hasSprint) return `${m.assigned} assigned, ${usual}`;
  return usual.charAt(0).toUpperCase() + usual.slice(1);
}

type Plan = Omit<SprintPlan, "advice">;
type Name = (memberId: number) => string;
/** Links the advice to a person when it is about exactly one. */
const about = (members: MemberPlan[]) => {
  const [only, ...others] = members;
  return only && !others.length ? { memberId: only.memberId } : {};
};

/** The page title and the first advice about the sprint's load, worded the same way. */
export function loadWords(
  name: string,
  load: number,
  range: { low: number; likely: number; high: number },
): { verdict: string; tone: Advice["tone"]; title: string } {
  const { low, likely, high } = range;
  if (load > high)
    return {
      verdict: `${name} has about ${pts(load - likely)} too many`,
      tone: "warn",
      title: `Sprint load is ${pts(load - high)} above the team's range`,
    };
  if (load > likely)
    return {
      verdict: `${name} is full`,
      tone: "good",
      title: "Sprint load is above the usual figure, still within the range",
    };
  if (load === likely)
    return { verdict: `${name} is full`, tone: "good", title: "Sprint load matches the usual figure" };
  if (load >= low)
    return {
      verdict: `${name} has room for about ${pts(likely - load)}`,
      tone: "good",
      title: "Sprint load is below the usual figure, still within the range",
    };
  return {
    verdict: `${name} has room for about ${pts(likely - load)}`,
    tone: "info",
    title: `Sprint has room for about ${pts(likely - load)}`,
  };
}

/** The sprint as a whole. The wording follows the team figures, even if one person is over theirs. */
function loadAdvice(plan: Plan): Advice[] {
  const load = plan.assigned + plan.unassigned;
  const loose = plan.unassigned ? `, ${plan.unassigned} of them unassigned` : "";
  const detail = `${pts(load)} open in the sprint${loose}. The team estimate is ${plan.low} to ${plan.high}, likely ${plan.likely}.`;
  const { tone, title } = loadWords("Sprint", load, plan);
  return [{ tone, title, detail, from: "jira" }];
}

function awayAdvice(plan: Plan, name: Name): Advice[] {
  const away = plan.members.filter(
    (m) => m.workingDays > 0 && (m.workingDays - m.availableDays) / m.workingDays >= 0.4,
  );
  const [first, ...others] = away;
  if (!first) return [];
  return [
    {
      tone: "warn",
      ...about(away),
      title: others.length
        ? "Several people are away for much of the sprint"
        : `${name(first.memberId)} is away for much of the sprint`,
      detail: others.length
        ? `${list(away.map((m) => name(m.memberId)))} are each out for much of it. Plan handovers early.`
        : "Plan handovers early.",
    },
  ];
}

function overdueAdvice(team: Team, name: Name): Advice[] {
  const [worst, ...rest] = overdue(team.snapshot, team.flows, team.todayDay);
  if (!worst) return [];
  const { flow: f, usual } = worst;
  const others = rest.map((r) => r.flow.issue.key);
  const more = others.length
    ? ` ${others.length === 1 ? "1 more ticket is" : `${others.length} more tickets are`} also past the usual time: ${list(others)}.`
    : "";
  // ageDays counts from the start of work, development included, so only a review stage is named as such.
  const state = isReviewIssue(team.snapshot, f.issue)
    ? `started it ${days(f.ageDays)} ago and it is now in review`
    : `has had it in progress for ${days(f.ageDays)}`;
  return [
    {
      tone: "warn",
      memberId: f.memberId,
      title: `${f.issue.key} is taking longer than usual`,
      detail: `${name(f.memberId)} ${state}; 85% of similar work finished within ${usual.toFixed(1)}. Ask what is blocking it.${more}`,
      from: "jira",
    },
  ];
}

function estimateAdvice(open: Issue[]): Advice[] {
  const missing = open.filter((i) => i.points === null);
  if (!missing.length) return [];
  const one = missing.length === 1;
  const keys = `${list(missing.slice(0, 4).map((i) => i.key))}${missing.length > 4 ? " and others" : ""}`;
  return [
    {
      tone: "warn",
      title: `${missing.length} sprint ${one ? "ticket has" : "tickets have"} no estimate`,
      detail: `${keys} ${one ? "is" : "are"} not counted in the load above.`,
      from: "jira",
    },
  ];
}

/** Points to the smallest size that tends not to fit in a sprint. */
function sizeAdvice(team: Team): Advice[] {
  const sprintDays = team.teamDays.length;
  if (!sprintDays) return [];
  for (const { points, cycle } of sizeTable(team.snapshot, team.from, team.todayDay)) {
    if (cycle.n >= 3 && cycle.p85 !== null && cycle.p85 > sprintDays) {
      return [
        {
          tone: "info",
          title: `Split work estimated at ${pts(points)} or more`,
          detail: `85% of ${points} point tickets finished within ${days(cycle.p85)} (${cycle.n} finished), longer than the sprint's ${sprintDays}.`,
          from: "jira",
        },
      ];
    }
  }
  return [];
}

function reviewAdvice(team: Team): Advice[] {
  const recent = team.flows.filter((f) => f.doneAt && toDay(new Date(f.doneAt)) >= team.from);
  const review = dist(recent.map((f) => f.reviewDays));
  const cycle = dist(recent.map((f) => f.cycleDays));
  if (review.n < 5 || cycle.n < 5 || review.median === null || !cycle.median) return [];
  if (review.median / cycle.median <= 0.4) return [];
  return [
    {
      tone: "info",
      title: "Review is a large share of delivery time",
      detail: `Median review takes ${days(review.median)} of a ${cycle.median.toFixed(1)} day cycle (${review.n} finished). A daily review slot could shorten it.`,
      from: reviewFrom(team.snapshot.pulls),
    },
  ];
}

function historyAdvice(plan: Plan, name: Name): Advice[] {
  const thin = plan.members.filter((m) => m.basis !== "own");
  if (!thin.length) return [];
  const nobody = plan.members.every((m) => m.basis === "none");
  return [
    {
      tone: "info",
      ...about(thin),
      title: "Not enough history for some estimates",
      detail: nobody
        ? "Nobody has enough finished, estimated work yet, so no capacity is suggested."
        : `${list(thin.map((m) => name(m.memberId)))}: the team average is used instead.`,
      from: "jira",
    },
  ];
}

/** Most important first, at most six. Describes load and process; never ranks people. */
function advise(team: Team, active: Member[], plan: Plan, hasSprint: boolean): Advice[] {
  const names = new Map(active.map((m) => [m.id, m.name]));
  const name: Name = (id) => names.get(id) ?? "Someone";
  const known = hasSprint ? plan.members.filter((m) => m.basis !== "none") : [];

  return [
    ...(known.length ? loadAdvice(plan) : []),
    ...awayAdvice(plan, name),
    ...overdueAdvice(team, name),
    ...estimateAdvice(team.open),
    ...sizeAdvice(team),
    ...reviewAdvice(team),
    ...historyAdvice(plan, name),
  ].slice(0, 6);
}
