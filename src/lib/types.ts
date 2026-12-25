/** Shared contracts. Timestamps are ISO-8601 UTC strings; days are local "YYYY-MM-DD" strings. */

export const PRESENCE = ["office", "remote", "vacation", "sick", "other"] as const;
export type PresenceStatus = (typeof PRESENCE)[number];
/** Statuses on which a person is available to work. An unmarked working day also counts as available. */
export const WORKING_STATUSES: readonly PresenceStatus[] = ["office", "remote"];

export interface Member {
  id: number;
  name: string;
  role: string;
  /** Optional group, "" when none. */
  groupName: string;
  /** Share of a present day that goes to sprint work, 0-100. 100 = no adjustment. */
  focus: number;
  jiraAccountId: string | null;
  githubLogin: string | null;
  active: boolean;
}

export interface PresenceEntry {
  memberId: number;
  day: string;
  status: PresenceStatus;
}
/** Private to the team lead. Open notes show up on the person's page until ticked off. */
export interface Note {
  id: number;
  memberId: number;
  day: string;
  text: string;
  done: boolean;
}
export interface Holiday {
  day: string;
  name: string;
}

export interface Issue {
  key: string;
  summary: string;
  type: string;
  status: string;
  statusCategory: "todo" | "doing" | "done";
  assigneeId: string | null;
  points: number | null;
  createdAt: string;
  resolvedAt: string | null;
  sprintId: number | null;
  url: string;
}
export interface Transition {
  issueKey: string;
  at: string;
  from: string;
  to: string;
}

export interface PullRequest {
  /** "owner/repo#12" */
  id: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  createdAt: string;
  firstReviewAt: string | null;
  mergedAt: string | null;
  closedAt: string | null;
  additions: number;
  deletions: number;
  draft: boolean;
  /** Jira key found in the branch, title or body. */
  issueKey: string | null;
  url: string;
}

export interface Sprint {
  id: number;
  name: string;
  state: "active" | "future" | "closed";
  startAt: string | null;
  endAt: string | null;
}

export interface DirectoryUser {
  source: "jira" | "github";
  id: string;
  name: string;
}

export interface SyncRun {
  id: number;
  source: "jira" | "github";
  finishedAt: string;
  ok: boolean;
  message: string;
}

export interface Settings {
  /** 0 = Sunday ... 6 = Saturday */
  workWeek: number[];
  /** Lower-cased comparison. Status names that mark each stage in Jira. */
  devStatuses: string[];
  reviewStatuses: string[];
  doneStatuses: string[];
  /** How far back statistics and sync look. */
  historyDays: number;
  jiraSite: string; // "acme.atlassian.net"
  jiraEmail: string;
  jiraProjects: string[];
  jiraBoardId: number | null;
  /** "github.com", "acme.ghe.com" or a self-hosted server such as "github.acme.com". */
  githubHost: string;
  /** cli = go through the GitHub CLI already signed in on this computer; no token is stored. */
  githubAuth: "cli" | "token";
  githubRepos: string[]; // "owner/repo"
  /** Adds the Israeli Hebrew holidays computed in hebrew-holidays.ts to the holidays that count. */
  hebrewHolidays: boolean;
}
export type SecretName = "jiraToken" | "githubToken";

/** Everything the pure metrics code needs. */
export interface Snapshot {
  members: Member[];
  presence: PresenceEntry[];
  holidays: Holiday[];
  issues: Issue[];
  transitions: Transition[];
  pulls: PullRequest[];
  sprints: Sprint[];
  settings: Settings;
}

/* ---------- metrics output (src/lib/metrics.ts) ---------- */

/** Durations are in working days: elapsed time minus weekends, holidays and that person's days off. */
export interface Dist {
  n: number;
  median: number | null;
  p85: number | null;
}

export interface IssueFlow {
  issue: Issue;
  memberId: number | null;
  pull: PullRequest | null;
  devStartedAt: string | null;
  doneAt: string | null;
  /** dev status -> PR opened (or review status when no PR is linked) */
  devDays: number | null;
  /** PR opened -> merged (or review status -> done when no PR is linked) */
  reviewDays: number | null;
  /** dev status -> done */
  cycleDays: number | null;
  /** Working days so far for issues started but not done. */
  ageDays: number | null;
}

export interface MemberStats {
  memberId: number;
  doneIssues: number;
  donePoints: number;
  dev: Dist;
  review: Dist;
  cycle: Dist;
  /** PR opened -> first review */
  firstReview: Dist;
  mergedPulls: number;
  medianPullSize: number | null;
  availableDays: number;
  /** donePoints / availableDays; null when there is not enough data */
  pointsPerDay: number | null;
  inProgress: IssueFlow[];
}

export interface PresenceCount {
  memberId: number;
  counts: Record<PresenceStatus, number>;
  unmarked: number;
  workingDays: number;
}

export interface WeekPoint {
  weekStart: string;
  issues: number;
  points: number;
  medianCycle: number | null;
}
/** What an estimate has really cost: working days per story-point size. */
export interface SizeRow {
  points: number;
  cycle: Dist;
}

export interface MemberPlan {
  memberId: number;
  workingDays: number;
  availableDays: number;
  /** Suggested points: low / likely / high. */
  low: number;
  likely: number;
  high: number;
  /** Points already assigned in the sprint, not done. */
  assigned: number;
  /** "own" history, or "team" average when the person has too little history, "none" when nobody has. */
  basis: "own" | "team" | "none";
}
export interface Advice {
  tone: "warn" | "info" | "good";
  title: string;
  detail: string;
  memberId?: number;
}
export interface SprintPlan {
  start: string;
  end: string;
  members: MemberPlan[];
  low: number;
  likely: number;
  high: number;
  assigned: number;
  unassigned: number;
  advice: Advice[];
}
