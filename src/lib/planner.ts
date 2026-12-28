import { addDays, dayRange, toDay } from "./dates";
import {
  firstSeen,
  isDoneIssue,
  issueFlows,
  isWorkingDay,
  jiraDays,
  memberStats,
  quantile,
  type Sizing,
  sizing,
} from "./metrics";
import type { Issue, IssueFlow, Member, MemberPlan, MemberStats, Snapshot, SprintPlan } from "./types";

const round1 = (n: number) => Math.round(n * 10) / 10;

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
  return {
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
}
