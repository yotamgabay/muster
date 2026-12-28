import { reviewFrom } from "@/components/source";
import { addDays, dayRange, toDay } from "./dates";
import {
  amount,
  dist,
  firstSeen,
  isDoneIssue,
  isReviewIssue,
  issueFlows,
  isWorkingDay,
  jiraDays,
  memberStats,
  overdue,
  quantile,
  type Sizing,
  sizeTable,
  sizing,
  type Unit,
} from "./metrics";
import type { Advice, Issue, IssueFlow, Member, MemberPlan, MemberStats, Snapshot, SprintPlan } from "./types";

const round1 = (n: number) => Math.round(n * 10) / 10;
const days = (n: number) => `${n.toFixed(1)} working days`;
const list = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * 25th and 75th percentile of a member's sized work per available day over rolling two-week windows;
 * null under 4 usable windows. Single weeks swing too much: one long task makes a week read as zero.
 */
function pointsSpread(
  s: Snapshot,
  memberId: number,
  flows: IssueFlow[],
  from: string,
  todayDay: string,
  sz: Sizing,
): [number, number] | null {
  const points = new Map<string, number>();
  for (const f of flows) {
    if (f.memberId !== memberId || !f.doneAt) continue;
    const day = toDay(new Date(f.doneAt));
    points.set(day, (points.get(day) ?? 0) + (sz.of(f.issue) ?? 0));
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
  /** Sized work per available day across everyone with enough history; null when nobody has it. */
  rate: number | null;
  /** Open issues of the sprint being planned. */
  open: Issue[];
  /** Team working days of the sprint. */
  teamDays: string[];
  from: string;
  todayDay: string;
  /** Estimated days or tickets: what the load is counted in. */
  sz: Sizing;
}

const sumPoints = (issues: Issue[], sz: Sizing) => issues.reduce((n, i) => n + (sz.of(i) ?? 0), 0);

/** A person's plan, plus the unrounded figures so the team total is rounded once, not per person. */
interface Planned {
  member: MemberPlan;
  exact: { low: number; likely: number; high: number };
}

function planMember(team: Team, m: Member): Planned {
  const { snapshot: s, teamDays } = team;
  const availableDays = teamDays.filter((d) => isWorkingDay(s, m.id, d)).length;
  const own = team.stats.get(m.id)?.pointsPerDay ?? null;
  let basis: MemberPlan["basis"] = "none";
  if (own !== null) basis = "own";
  else if (team.rate !== null) basis = "team";
  // Own history already reflects time spent away from sprint work; focus only adjusts the team average.
  const likely = own !== null ? own * availableDays : (team.rate ?? 0) * availableDays * (m.focus / 100);
  const spread = basis === "own" ? pointsSpread(s, m.id, team.flows, team.from, team.todayDay, team.sz) : null;
  const low = spread ? spread[0] * availableDays : likely * 0.75;
  const high = spread ? spread[1] * availableDays : likely * 1.25;
  const exact = { low: Math.min(low, likely), likely, high: Math.max(high, likely) };
  return {
    member: {
      memberId: m.id,
      workingDays: teamDays.length,
      availableDays,
      low: Math.round(exact.low),
      likely: Math.round(exact.likely),
      high: Math.round(exact.high),
      assigned: m.jiraAccountId
        ? round1(
            sumPoints(
              team.open.filter((i) => i.assigneeId === m.jiraAccountId),
              team.sz,
            ),
          )
        : null,
      basis,
    },
    exact,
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
  const from = addDays(todayDay, -(Math.max(1, jiraDays(s.settings)) - 1));
  const active = s.members.filter((m) => m.active);
  const stats = memberStats(s, from, todayDay, now);
  const rated = stats.filter((x) => x.pointsPerDay !== null);
  const ratedDays = rated.reduce((n, x) => n + x.availableDays, 0);
  const team: Team = {
    snapshot: s,
    flows: issueFlows(s, now),
    stats: new Map(stats.map((x) => [x.memberId, x])),
    rate: ratedDays ? rated.reduce((n, x) => n + (x.donePoints ?? 0), 0) / ratedDays : null,
    open: sprintId === null ? [] : s.issues.filter((i) => i.sprintId === sprintId && !isDoneIssue(s, i)),
    teamDays: dayRange(start, end).filter((d) => isWorkingDay(s, null, d)),
    from,
    todayDay,
    sz: sizing(s),
  };

  const planned = active.map((m) => planMember(team, m));
  const members = planned.map((p) => p.member);
  const accounts = new Set(active.map((m) => m.jiraAccountId).filter(Boolean));
  const total = (k: "assigned") => members.reduce((n, m) => n + (m[k] ?? 0), 0);
  // Summed unrounded, then rounded once: rounding each person first drifts by up to half a unit per person.
  const teamTotal = (k: "low" | "likely" | "high") => Math.round(planned.reduce((n, p) => n + p.exact[k], 0));
  // Held by someone outside the active team: part of the load, named apart from unassigned work.
  const unlinked = sumPoints(
    team.open.filter((i) => !!i.assigneeId && !accounts.has(i.assigneeId)),
    team.sz,
  );
  const plan: Plan = {
    start,
    end,
    members,
    low: teamTotal("low"),
    likely: teamTotal("likely"),
    high: teamTotal("high"),
    assigned: round1(total("assigned") + unlinked),
    unassigned: round1(
      sumPoints(
        team.open.filter((i) => !i.assigneeId),
        team.sz,
      ),
    ),
    others: round1(unlinked),
  };

  return { ...plan, advice: advise(team, active, plan, sprintId !== null) };
}

/** What the Sprint page states about one person: plain figures, the same wording for everyone. */
export function loadFacts(m: MemberPlan, hasSprint: boolean, unit: Unit = "tickets"): string {
  const assigned = m.assigned ?? 0;
  const unknown = hasSprint && m.assigned === null;
  if (m.basis === "none") {
    if (unknown) return "Assigned unknown, no history yet";
    return hasSprint && assigned > 0 ? `${amount(assigned, unit)} assigned, no history yet` : "No history yet";
  }
  if (m.availableDays === 0) {
    if (unknown) return "Away, assigned unknown";
    return assigned > 0 ? `Away, ${amount(assigned, unit)} assigned` : "Away";
  }
  const usual = m.basis === "own" ? `usually ${m.likely}` : `team average ${m.likely}`;
  if (unknown) return `Assigned unknown, ${usual}`;
  if (hasSprint) return `${amount(assigned, unit)} assigned, ${usual}`;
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
  unit: Unit = "tickets",
): { verdict: string; tone: Advice["tone"]; title: string } {
  const { low, likely, high } = range;
  if (load > high)
    return {
      verdict: `${name} has about ${amount(load - likely, unit)} too many`,
      tone: "warn",
      title: `Sprint load is ${amount(load - high, unit)} above the team's range`,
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
      verdict: `${name} has room for about ${amount(likely - load, unit)}`,
      tone: "good",
      title: "Sprint load is below the usual figure, still within the range",
    };
  return {
    verdict: `${name} has room for about ${amount(likely - load, unit)}`,
    tone: "info",
    title: `Sprint has room for about ${amount(likely - load, unit)}`,
  };
}

/** The sprint as a whole. The wording follows the team figures, even if one person is over theirs. */
function loadAdvice(plan: Plan, unit: Unit): Advice[] {
  const load = round1(plan.assigned + plan.unassigned);
  const unowned = plan.unassigned ? `, ${plan.unassigned} of them unassigned` : "";
  const others = plan.others ? `, ${plan.others} with other assignees` : "";
  const loose = `${unowned}${others}`;
  const range =
    unit === "tickets"
      ? `The team usually finishes ${plan.low} to ${plan.high}, likely ${plan.likely}.`
      : `The team estimate is ${plan.low} to ${plan.high}, likely ${plan.likely}.`;
  const detail = `${amount(load, unit)} open in the sprint${loose}. ${range}`;
  const { tone, title } = loadWords("Sprint", load, plan, unit);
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

function estimateAdvice(open: Issue[], sz: Sizing): Advice[] {
  // Counting tickets needs no estimate, so there is nothing missing to point out.
  if (sz.unit === "tickets") return [];
  const missing = open.filter((i) => sz.of(i) === null);
  if (!missing.length) return [];
  const one = missing.length === 1;
  const keys = list(missing.map((i) => i.key));
  return [
    {
      tone: "warn",
      title: `${missing.length} sprint ${one ? "ticket has" : "tickets have"} no estimate`,
      detail: `${keys} ${one ? "is" : "are"} not counted in the load above.`,
      from: "jira",
    },
  ];
}

/** Names the smallest estimate that tends not to fit in a sprint. */
function sizeAdvice(team: Team): Advice[] {
  const sprintDays = team.teamDays.length;
  if (!sprintDays || team.sz.unit === "tickets") return [];
  for (const { points, cycle } of sizeTable(team.snapshot, team.from, team.todayDay)) {
    if (cycle.n >= 3 && cycle.p85 !== null && cycle.p85 > sprintDays) {
      // Days read "2 days" here: "estimated" is already said by the words around it.
      const size = `${points} ${points === 1 ? "day" : "days"}`;
      const of = `tickets estimated at ${size}`;
      return [
        {
          tone: "info",
          title: `Split work estimated at ${size} or more`,
          detail: `85% of ${of} finished within ${days(cycle.p85)} (${cycle.n} timed), longer than the sprint's ${sprintDays}.`,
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
      detail: `Median review takes ${days(review.median)} of a ${cycle.median.toFixed(1)} day cycle (${review.n} timed). A daily review slot could shorten it.`,
      from: reviewFrom(recent, "reviewDays"),
    },
  ];
}

function historyAdvice(plan: Plan, name: Name, unit: Unit): Advice[] {
  const thin = plan.members.filter((m) => m.basis !== "own");
  if (!thin.length) return [];
  const nobody = plan.members.every((m) => m.basis === "none");
  const done = unit === "tickets" ? "finished work" : "finished, estimated work";
  return [
    {
      tone: "info",
      ...about(thin),
      title: "Not enough history for some estimates",
      detail: nobody
        ? `Nobody has enough ${done} yet, so no capacity is suggested.`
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
    ...(known.length ? loadAdvice(plan, team.sz.unit) : []),
    ...awayAdvice(plan, name),
    ...overdueAdvice(team, name),
    ...estimateAdvice(team.open, team.sz),
    ...sizeAdvice(team),
    ...reviewAdvice(team),
    ...historyAdvice(plan, name, team.sz.unit),
  ].slice(0, 6);
}
