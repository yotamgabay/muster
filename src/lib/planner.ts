import { addDays, dayRange, toDay } from "./dates";
import { dist, firstSeen, isDoneIssue, isWorkingDay, issueFlows, memberStats, quantile, sizeTable } from "./metrics";
import type { Advice, IssueFlow, Member, MemberPlan, MemberStats, Snapshot, SprintPlan } from "./types";

const pts = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;
const days = (n: number) => `${n.toFixed(1)} working days`;
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * 25th and 75th percentile of a member's points per available day over rolling two-week windows;
 * null under 4 usable windows. Single weeks swing too much: one long task makes a week read as zero.
 */
function pointsSpread(s: Snapshot, memberId: number, flows: IssueFlow[], from: string, todayDay: string): [number, number] | null {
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

/** Plan for an inclusive day range. sprintId selects which issues count as already assigned. */
export function planSprint(s: Snapshot, opts: { start: string; end: string; sprintId: number | null }, now: Date = new Date()): SprintPlan {
  // For a sprint already underway the plan still covers the whole range passed in, not just what is left.
  const { start, end, sprintId } = opts;
  const todayDay = toDay(now);
  const from = addDays(todayDay, -(Math.max(1, s.settings.historyDays) - 1));
  const active = s.members.filter((m) => m.active);
  const stats = new Map<number, MemberStats>(memberStats(s, from, todayDay, now).map((x) => [x.memberId, x]));
  const flows = issueFlows(s, now);

  const rated = [...stats.values()].filter((x) => x.pointsPerDay !== null);
  const ratedDays = rated.reduce((n, x) => n + x.availableDays, 0);
  const teamRate = ratedDays ? rated.reduce((n, x) => n + x.donePoints, 0) / ratedDays : null;

  const open = sprintId === null ? [] : s.issues.filter((i) => i.sprintId === sprintId && !isDoneIssue(s, i));
  const teamDays = dayRange(start, end).filter((d) => isWorkingDay(s, null, d));

  const members: MemberPlan[] = active.map((m) => {
    const availableDays = teamDays.filter((d) => isWorkingDay(s, m.id, d)).length;
    const own = stats.get(m.id)!.pointsPerDay;
    const basis: MemberPlan["basis"] = own !== null ? "own" : teamRate !== null ? "team" : "none";
    // Own history already reflects time spent away from sprint work; focus only adjusts the team average.
    const likely = own !== null ? own * availableDays : (teamRate ?? 0) * availableDays * (m.focus / 100);
    const spread = basis === "own" ? pointsSpread(s, m.id, flows, from, todayDay) : null;
    const low = spread ? spread[0] * availableDays : likely * 0.75;
    const high = spread ? spread[1] * availableDays : likely * 1.25;
    return {
      memberId: m.id,
      workingDays: teamDays.length,
      availableDays,
      low: Math.round(Math.min(low, likely)),
      likely: Math.round(likely),
      high: Math.round(Math.max(high, likely)),
      assigned: open.filter((i) => m.jiraAccountId && i.assigneeId === m.jiraAccountId).reduce((n, i) => n + (i.points ?? 0), 0),
      basis,
    };
  });

  const accounts = new Set(active.map((m) => m.jiraAccountId).filter(Boolean));
  const unassigned = open.filter((i) => !i.assigneeId || !accounts.has(i.assigneeId)).reduce((n, i) => n + (i.points ?? 0), 0);
  const total = (k: "low" | "likely" | "high" | "assigned") => members.reduce((n, m) => n + m[k], 0);
  const plan = { start, end, members, low: total("low"), likely: total("likely"), high: total("high"), assigned: total("assigned"), unassigned };

  return { ...plan, advice: advise(s, plan, { active, flows, open, from, todayDay, teamDays: teamDays.length, hasSprint: sprintId !== null }) };
}

interface Context {
  active: Member[];
  flows: IssueFlow[];
  open: Snapshot["issues"];
  from: string;
  todayDay: string;
  teamDays: number;
  hasSprint: boolean;
}

/** Most important first, at most six. Describes load and process; never ranks people. */
function advise(s: Snapshot, plan: Omit<SprintPlan, "advice">, c: Context): Advice[] {
  const out: Advice[] = [];
  const names = new Map(c.active.map((m) => [m.id, m.name]));
  const name = (id: number) => names.get(id)!;
  const known = plan.members.filter((m) => m.basis !== "none");
  const room = c.hasSprint
    ? known.filter((m) => m.assigned < m.low).sort((a, b) => b.likely - b.assigned - (a.likely - a.assigned))
    : [];
  const over = c.hasSprint ? known.filter((m) => m.assigned > m.high).sort((a, b) => b.assigned - b.high - (a.assigned - a.high)) : [];
  const spare = (m: MemberPlan) => `${name(m.memberId)} (about ${pts(m.likely - m.assigned)})`;

  for (const m of over.slice(0, 3)) {
    out.push({
      tone: "warn",
      memberId: m.memberId,
      title: `${name(m.memberId)} has more than fits`,
      detail: `${pts(m.assigned)} assigned against a high estimate of ${m.high}, ${pts(m.assigned - m.high)} over. `
        + (room.length ? `Room to take some: ${list(room.slice(0, 2).map(spare))}.` : "Nobody else has clear room, so consider moving work out of the sprint."),
    });
  }

  const load = plan.assigned + plan.unassigned;
  if (c.hasSprint && known.length) {
    const loose = plan.unassigned ? `, ${plan.unassigned} of them unassigned` : "";
    const figures = `${pts(load)} open in the sprint${loose}. The team estimate is ${plan.low} to ${plan.high}, likely ${plan.likely}.`;
    if (load > plan.high) out.push({ tone: "warn", title: `Sprint is over capacity by ${pts(load - plan.high)}`, detail: figures });
    else if (load < plan.low) out.push({ tone: "info", title: `Sprint has room for about ${pts(plan.likely - load)}`, detail: figures });
    else if (!over.length) out.push({ tone: "good", title: "Sprint load fits the estimate", detail: figures });
  }

  const away = plan.members.filter((m) => m.workingDays > 0 && (m.workingDays - m.availableDays) / m.workingDays >= 0.4);
  if (away.length) {
    out.push({
      tone: "warn",
      ...(away.length === 1 ? { memberId: away[0]!.memberId } : {}),
      title: away.length === 1 ? `${name(away[0]!.memberId)} is away for much of the sprint` : "Several people are away for much of the sprint",
      detail: `${list(away.map((m) => `${name(m.memberId)} is out ${m.workingDays - m.availableDays} of ${m.workingDays} working days`))}. Plan handovers early.`,
    });
  }

  if (room.length && !over.length) {
    out.push({
      tone: "info",
      ...(room.length === 1 ? { memberId: room[0]!.memberId } : {}),
      title: "Room for more work",
      detail: `Below their low estimate: ${list(room.slice(0, 3).map(spare))}.`,
    });
  }

  const sizes = sizeTable(s, c.from, c.todayDay);
  const teamP85 = dist(c.flows.filter((f) => f.doneAt && toDay(new Date(f.doneAt)) >= c.from).map((f) => f.cycleDays));
  const limit = (points: number | null) => {
    const row = sizes.find((r) => r.points === points);
    return row && row.cycle.n >= 3 ? row.cycle.p85 : teamP85.n >= 5 ? teamP85.p85 : null;
  };
  const stuck = c.flows
    .filter((f) => f.ageDays !== null && f.memberId !== null && names.has(f.memberId))
    .map((f) => ({ f, limit: limit(f.issue.points) }))
    .filter((x) => x.limit !== null && x.f.ageDays! > x.limit)
    .sort((a, b) => b.f.ageDays! - b.limit! - (a.f.ageDays! - a.limit!));
  if (stuck.length) {
    const { f, limit: usual } = stuck[0]!;
    out.push({
      tone: "warn",
      memberId: f.memberId!,
      title: `${f.issue.key} is taking longer than usual`,
      detail: `${name(f.memberId!)} has had it in progress for ${days(f.ageDays!)}; 85% of similar work finished within ${usual!.toFixed(1)}. Ask what is blocking it.`
        + (stuck.length > 1 ? ` ${stuck.length - 1} more in progress ${stuck.length === 2 ? "is" : "are"} also past the usual time.` : ""),
    });
  }

  const missing = c.open.filter((i) => i.points === null);
  if (missing.length) {
    out.push({
      tone: "warn",
      title: `${missing.length} sprint ${missing.length === 1 ? "issue has" : "issues have"} no estimate`,
      detail: `${list(missing.slice(0, 4).map((i) => i.key))}${missing.length > 4 ? " and others" : ""} ${missing.length === 1 ? "is" : "are"} not counted in the load above.`,
    });
  }

  const big = sizes.find((r) => r.cycle.n >= 3 && c.teamDays > 0 && r.cycle.p85! > c.teamDays);
  if (big) {
    out.push({
      tone: "info",
      title: `Split work estimated at ${pts(big.points)} or more`,
      detail: `85% of ${big.points} point issues finished within ${days(big.cycle.p85!)} (${big.cycle.n} finished), longer than the sprint's ${c.teamDays}.`,
    });
  }

  const recent = c.flows.filter((f) => f.doneAt && toDay(new Date(f.doneAt)) >= c.from);
  const review = dist(recent.map((f) => f.reviewDays)), cycle = dist(recent.map((f) => f.cycleDays));
  if (review.n >= 5 && cycle.n >= 5 && cycle.median! > 0 && review.median! / cycle.median! > 0.4) {
    out.push({
      tone: "info",
      title: "Review is a large share of delivery time",
      detail: `Median review takes ${days(review.median!)} of a ${cycle.median!.toFixed(1)} day cycle (${review.n} finished). A daily review slot could shorten it.`,
    });
  }

  const thin = plan.members.filter((m) => m.basis !== "own");
  if (thin.length) {
    out.push({
      tone: "info",
      ...(thin.length === 1 ? { memberId: thin[0]!.memberId } : {}),
      title: "Not enough history for some estimates",
      detail: thin.length === plan.members.length && !known.length
        ? "Nobody has enough finished, estimated work yet, so no capacity is suggested."
        : `${list(thin.map((m) => name(m.memberId)))}: the team average is used instead.`,
    });
  }

  return out.slice(0, 6);
}
