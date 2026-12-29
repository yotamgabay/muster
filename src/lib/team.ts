/** What the Team screen shows of each person's Jira work. Pure: data in, numbers and keys out, no words. */
import { isDoneIssue, isReviewIssue, issueFlows, isUnderWay, sizing } from "./metrics";
import type { Issue, Snapshot } from "./types";

export type TaskState = "todo" | "progress" | "review" | "blocked";

export interface Load {
  memberId: number;
  /** Has a Jira account, so their tickets are known. */
  linked: boolean;
  /** Sizes of their tickets in the running sprints, in the team's unit. */
  done: number;
  progress: number;
  notStarted: number;
  /** Unfinished tickets that are in a running sprint or under way. */
  tasks: { key: string; title: string; state: TaskState }[];
}

const ORDER: TaskState[] = ["review", "progress", "blocked", "todo"];
const rounded = (n: number) => Math.round(n * 10) / 10;

/** One entry per active member, in the team's order. */
export function teamLoad(s: Snapshot, now: Date = new Date()): Load[] {
  const flows = new Map(issueFlows(s, now).map((f) => [f.issue.key, f]));
  const running = new Set(s.sprints.filter((x) => x.state === "active").map((x) => x.id));
  const inSprint = (i: Issue) => i.sprintId !== null && running.has(i.sprintId);
  const sz = sizing(s);
  const dev = new Set(s.settings.devStatuses.map((x) => x.trim().toLowerCase()));
  const underWay = (i: Issue) => {
    const flow = flows.get(i.key);
    return (
      (!!flow && isUnderWay(flow)) ||
      isReviewIssue(s, i) ||
      dev.has(i.status.trim().toLowerCase()) ||
      i.statusCategory === "doing"
    );
  };
  const stateOf = (i: Issue): TaskState => {
    if (flows.get(i.key)?.blockedSince) return "blocked";
    if (isReviewIssue(s, i)) return "review";
    return underWay(i) ? "progress" : "todo";
  };

  return s.members
    .filter((m) => m.active)
    .map((m) => {
      const mine = m.jiraAccountId ? s.issues.filter((i) => i.assigneeId === m.jiraAccountId) : [];
      const sprint = mine.filter(inSprint);
      const sum = (list: Issue[]) => rounded(list.reduce((n, i) => n + (sz.of(i) ?? 0), 0));
      const open = sprint.filter((i) => !isDoneIssue(s, i));
      return {
        memberId: m.id,
        linked: !!m.jiraAccountId,
        done: sum(sprint.filter((i) => isDoneIssue(s, i))),
        progress: sum(open.filter(underWay)),
        notStarted: sum(open.filter((i) => !underWay(i))),
        tasks: mine
          .filter((i) => !isDoneIssue(s, i) && (inSprint(i) || underWay(i)))
          .map((i) => ({ key: i.key, title: i.summary, state: stateOf(i) }))
          .sort(
            (a, b) =>
              ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.key.localeCompare(b.key, "en", { numeric: true }),
          ),
      };
    });
}
