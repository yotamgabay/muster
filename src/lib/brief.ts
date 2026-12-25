/** What a lead should notice today. Pure: Snapshot in, short sentences out. */
import { addDays, dayRange, formatDay, toDay } from "./dates";
import { dist, issueFlows, isWorkingDay, memberStats, overdue, workingDaysBetween } from "./metrics";
import type { IssueFlow, Member, PresenceStatus, PullRequest, Snapshot, SprintPlan } from "./types";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Durations in words: "3 hours" would mislead for working time, so under a day is just that. */
export const inDays = (n: number) => (n < 0.75 ? "less than a day" : plural(Math.round(n), "day"));
const first = (m: Member) => m.name.split(" ")[0]!;

export interface Attention {
  title: string;
  detail: string;
  href: string;
  external?: boolean;
}

const statusOn = (s: Snapshot, memberId: number, day: string): PresenceStatus | null =>
  s.presence.find((p) => p.memberId === memberId && p.day === day)?.status ?? null;

function byLogin(s: Snapshot) {
  return new Map(s.members.filter((m) => m.active && m.githubLogin).map((m) => [m.githubLogin!.toLowerCase(), m]));
}

/** Open pull requests nobody has reviewed after a full working day. */
export function waitingForReview(s: Snapshot, now: Date): { pull: PullRequest; member: Member; days: number }[] {
  const people = byLogin(s);
  return s.pulls
    .filter((p) => !p.closedAt && !p.mergedAt && !p.firstReviewAt && !p.draft)
    .flatMap((pull) => {
      const member = people.get(pull.author.toLowerCase());
      // Reviewers are the rest of the team, so the author's own days off do not stop the clock.
      const days = workingDaysBetween(s, null, pull.createdAt, now.toISOString());
      return member && days >= 1 ? [{ pull, member, days }] : [];
    })
    .sort((a, b) => b.days - a.days);
}

/** Most urgent first. `next` is the plan for the coming sprint, if there is one. */
export function needsYou(
  s: Snapshot,
  next: { name: string; plan: SprintPlan } | null,
  now: Date = new Date(),
): Attention[] {
  const out: Attention[] = [];
  const day = toDay(now);
  const members = s.members.filter((m) => m.active);
  const byId = new Map(members.map((m) => [m.id, m]));

  const waiting = waitingForReview(s, now);
  for (const w of waiting) {
    out.push({
      title: `${first(w.member)}’s pull request needs a reviewer`,
      detail: `${w.pull.title}. Waiting ${inDays(w.days)}.`,
      href: w.pull.url,
      external: true,
    });
  }
  const covered = new Set(waiting.map((w) => w.pull.issueKey));
  const slow = new Map<number, ReturnType<typeof overdue>>();
  for (const x of overdue(s, issueFlows(s, now), day)) {
    if (!covered.has(x.flow.issue.key)) slow.set(x.flow.memberId!, [...(slow.get(x.flow.memberId!) ?? []), x]);
  }
  for (const [id, list] of slow) {
    const m = byId.get(id)!,
      { flow, usual } = list[0]!;
    if (list.length > 1)
      out.push({
        title: `${first(m)} may be stuck on ${list.length} tasks`,
        detail: `${list.map((x) => x.flow.issue.key).join(", ")} are taking longer than usual.`,
        href: `/people/${id}`,
      });
    else
      out.push({
        title: `${first(m)} may be stuck`,
        detail: `${flow.issue.key} ${flow.issue.summary}. ${plural(Math.round(flow.ageDays!), "day")} so far, similar work takes up to ${usual.toFixed(1)}.`,
        href: flow.issue.url,
        external: true,
      });
  }
  for (const m of next?.plan.members ?? []) {
    if (m.basis !== "none" && m.assigned > m.high) {
      out.push({
        title: `${first(byId.get(m.memberId)!)} has too much in ${next!.name}`,
        detail: `${plural(m.assigned, "point")} assigned, about ${m.likely} fits.`,
        href: "/planner",
      });
    }
  }
  const thin = thinDays(s, day, addDays(day, 14));
  if (thin.length) {
    const f = thin[0]!;
    out.push({
      title: `Only ${f.present} of ${members.length} in on ${formatDay(f.day, { weekday: "short", day: "numeric", month: "short" })}`,
      detail:
        thin.length > 1
          ? `${plural(thin.length, "thin day")} in the next two weeks.`
          : "The only thin day in the next two weeks.",
      href: `/presence?month=${f.day.slice(0, 7)}`,
    });
  }
  const unmarked = isWorkingDay(s, null, day) ? members.filter((m) => !statusOn(s, m.id, day)) : [];
  if (unmarked.length)
    out.push({
      title: `${plural(unmarked.length, "person", "people")} not marked today`,
      detail: unmarked.map(first).join(", "),
      href: "/presence",
    });
  return out;
}

/** Working days when at most half the team is available, today excluded. */
export function thinDays(s: Snapshot, from: string, to: string): { day: string; present: number }[] {
  const members = s.members.filter((m) => m.active);
  if (members.length < 3) return [];
  return dayRange(addDays(from, 1), to)
    .filter((d) => isWorkingDay(s, null, d))
    .map((day) => ({ day, present: members.filter((m) => isWorkingDay(s, m.id, day)).length }))
    .filter((x) => x.present <= members.length / 2);
}

export type Health = "good" | "tight" | "over" | "unknown";
/** Open points against what the team usually finishes in the days left. */
export function sprintHealth(plan: SprintPlan): Health {
  const load = plan.assigned + plan.unassigned;
  if (plan.members.every((m) => m.basis === "none")) return "unknown";
  return load > plan.high ? "over" : load > plan.likely ? "tight" : "good";
}

export interface StandupRow {
  member: Member;
  finished: IssueFlow[];
  opened: PullRequest[];
  now: (IssueFlow & { late: boolean })[];
}
export interface Standup {
  since: string;
  rows: StandupRow[];
  away: { member: Member; status: PresenceStatus }[];
}

/** Everything since the start of the previous team working day. */
export function standup(s: Snapshot, now: Date = new Date()): Standup {
  const day = toDay(now);
  let since = addDays(day, -1);
  for (let i = 0; i < 14 && !isWorkingDay(s, null, since); i++) since = addDays(since, -1);
  const flows = issueFlows(s, now);
  const late = new Set(overdue(s, flows, day).map((x) => x.flow.issue.key));
  const out: Standup = { since, rows: [], away: [] };
  for (const member of s.members.filter((m) => m.active)) {
    const status = statusOn(s, member.id, day);
    if (status && !["office", "remote"].includes(status)) {
      out.away.push({ member, status });
      continue;
    }
    const mine = flows.filter((f) => f.memberId === member.id);
    const finished = mine.filter((f) => f.doneAt && toDay(new Date(f.doneAt)) >= since);
    const done = new Set(finished.map((f) => f.issue.key));
    out.rows.push({
      member,
      finished,
      opened: s.pulls.filter(
        (p) =>
          member.githubLogin &&
          p.author.toLowerCase() === member.githubLogin.toLowerCase() &&
          toDay(new Date(p.createdAt)) >= since &&
          !(p.issueKey && done.has(p.issueKey)),
      ),
      now: mine
        .filter((f) => f.ageDays !== null)
        .sort((a, b) => b.ageDays! - a.ageDays!)
        .map((f) => ({ ...f, late: late.has(f.issue.key) })),
    });
  }
  return out;
}

/** Plain text for pasting into a chat. */
export function standupText(st: Standup, day: string): string {
  const issue = (f: IssueFlow) => `${f.issue.key} ${f.issue.summary}`;
  const lines = [`Standup, ${formatDay(day, { weekday: "long", day: "numeric", month: "long" })}`];
  for (const r of st.rows) {
    lines.push("", r.member.name);
    for (const f of r.finished) lines.push(`- Finished: ${issue(f)}`);
    for (const p of r.opened) lines.push(`- Opened: ${p.title}`);
    for (const f of r.now) lines.push(`- In progress: ${issue(f)}${f.late ? " (longer than usual)" : ""}`);
    if (!r.finished.length && !r.opened.length && !r.now.length) lines.push("- No tracked work");
  }
  if (st.away.length) lines.push("", `Away: ${st.away.map((a) => a.member.name).join(", ")}`);
  return lines.join("\n");
}

/** Conversation starters for a 1:1: something to thank them for first, then things to ask about. */
export function talkingPoints(s: Snapshot, memberId: number, now: Date = new Date()): string[] {
  const out: string[] = [];
  const day = toDay(now),
    from = addDays(day, -29);
  const flows = issueFlows(s, now);
  const recent = flows.filter(
    (f) => f.memberId === memberId && f.doneAt && toDay(new Date(f.doneAt)) >= addDays(day, -14),
  );
  const best = [...recent].sort((a, b) => (b.issue.points ?? 0) - (a.issue.points ?? 0))[0];
  if (best) out.push(`Finished ${best.issue.key}, ${best.issue.summary}. Worth a mention.`);
  for (const { flow } of overdue(s, flows, day)
    .filter((x) => x.flow.memberId === memberId)
    .slice(0, 2)) {
    out.push(`${flow.issue.key}, ${flow.issue.summary}, is taking longer than usual. What is in the way?`);
  }
  const stats = memberStats(s, from, day, now);
  const mine = stats.find((x) => x.memberId === memberId);
  const team = dist(stats.map((x) => x.review.median));
  if (
    mine &&
    mine.review.n >= 3 &&
    team.n >= 3 &&
    mine.review.median! > team.median! * 1.5 &&
    mine.review.median! - team.median! >= 0.5
  ) {
    out.push(
      `Their pull requests wait ${mine.review.median!.toFixed(1)} days to merge, the team’s usual is ${team.median!.toFixed(1)}. Are reviewers hard to find?`,
    );
  }
  if (mine && mine.inProgress.length >= 4)
    out.push(`${mine.inProgress.length} tasks in progress at once. Can some wait?`);
  const marks = s.presence.filter((p) => p.memberId === memberId).sort((a, b) => a.day.localeCompare(b.day));
  const cutoff = addDays(day, -90);
  if (marks[0] && marks[0].day <= cutoff && !marks.some((p) => p.status === "vacation" && p.day > cutoff))
    out.push("No vacation in the last 90 days, and none booked. Do they need a break?");
  return out;
}
