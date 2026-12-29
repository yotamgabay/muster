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
  /** When Jira last changed the ticket. Null for data synced before it was kept. */
  updatedAt?: string | null;
  /** The team's own estimate in working days, read from its estimate field. Null when none. */
  estimate?: number | null;
  /** The estimate field's raw value when it could not be read, such as "Large". */
  estimateText?: string | null;
}
export interface Transition {
  issueKey: string;
  at: string;
  from: string;
  to: string;
}

/** A Jira epic. Kept apart from the tickets: epics never count in the figures. */
export interface Epic {
  key: string;
  summary: string;
  statusCategory: Issue["statusCategory"];
  url: string;
}
/** A child ticket of an epic. `finishedAt` is set once its status category is done. */
export interface EpicTicket {
  key: string;
  epicKey: string;
  summary: string;
  status: string;
  statusCategory: Issue["statusCategory"];
  finishedAt: string | null;
  url: string;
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
  /** Last time it was marked ready for review. Filled when the snapshot loads, never stored in the pull table. */
  readyAt?: string | null;
  /** When the review clock starts: first ready for review, else creation. Filled when the snapshot loads, never stored. */
  clockFrom?: string;
  /** An open draft that was never ready for review. Filled when the snapshot loads, never stored. */
  neverReady?: boolean;
  mergedAt: string | null;
  closedAt: string | null;
  additions: number;
  deletions: number;
  draft: boolean;
  /** Jira key found in the branch, title or body. */
  issueKey: string | null;
  url: string;
}

export type ReviewState = "approved" | "changes" | "commented" | "dismissed";
/** Review activity of one pull request, read from GitHub. Times are ISO. */
export interface PullActivity {
  pullId: string;
  /** Last time the pull request was marked ready for review. */
  readyAt: string | null;
  /**
   * First time it was ready for review, when the first draft or ready event was a ready. Null when it was opened
   * ready, so the clock starts at creation. Absent in activity stored before this field.
   */
  firstReadyAt?: string | null;
  /** Draft stretches after the clock starts: from the change to draft until the next ready, or null while still a draft. */
  redrafts?: { from: string; to: string | null }[];
  requests: { reviewer: string; at: string; removedAt: string | null }[];
  reviews: { author: string; state: ReviewState; at: string }[];
  comments: { author: string; at: string; kind: "review" | "issue" }[];
  commits: {
    at: string;
    checks: "passed" | "failed" | null;
    checkedAt: string | null;
    /** How many checks ended each way. Absent with no check results, and in activity stored before this field. */
    runs?: { passed: number; failed: number; running: number };
  }[];
  /** The most changed files, largest first. Absent when not read. */
  files?: { path: string; lines: number }[];
}

export interface Sprint {
  id: number;
  name: string;
  state: "active" | "future" | "closed";
  startAt: string | null;
  endAt: string | null;
  /** When the sprint was really completed, which can be before endAt. Null when unknown. */
  completedAt?: string | null;
  /**
   * Closed with all committed work done, and none moved out. Null until a sync has checked it.
   * Stored as 0 or 1; read with `!!`.
   */
  clean?: boolean | null;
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

/** "fast" = Parakeet (about 10 times faster, less accurate); "accurate" = Whisper. */
export type WordsModel = "fast" | "accurate";
/** Language of drafted Jira tasks: the meeting's own, Hebrew or English. */
export type TaskLang = "meeting" | "he" | "en";

export interface Settings {
  /** 0 = Sunday ... 6 = Saturday */
  workWeek: number[];
  /** Lower-cased comparison. Status names that mark each stage in Jira. */
  devStatuses: string[];
  reviewStatuses: string[];
  doneStatuses: string[];
  /** Status names for work that is stuck or waiting, such as Blocked or On hold. May be empty. */
  blockedStatuses: string[];
  /** How far back statistics and sync look. */
  historyDays: number;
  /** How far back the last GitHub sync looked. Unset until one has run; widening historyDays does not change it. */
  githubSyncedDays?: number;
  /** How far back the last successful Jira sync looked. Unset until one has run; widening historyDays does not change it. */
  jiraSyncedDays?: number;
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
  /** Address of the LiteLLM proxy, without /v1. "" when none is connected. */
  llmUrl: string;
  /** Model that writes summaries, as named by listModels(). "" = the first one offered. */
  summaryModel: string;
  /** A LiteLLM model name typed by hand, tried with one request. Used when the list of models gives nothing. "" = none. */
  llmModel: string;
  /** The last check of the saved LiteLLM server failed. */
  llmFailed?: boolean;
  /** Which model writes the words of a meeting transcript. */
  wordsModel: WordsModel;
  /** "live": the words are written while a meeting is recorded. "after": only after the recording. Missing = "live". */
  liveWords?: "live" | "after";
  /** The Jira custom field the team writes its estimate in. Null = none. */
  estimateField?: { id: string; name: string } | null;
  /** Jira custom fields seen at the last sync, for the picker. */
  jiraFields?: { id: string; name: string }[];
  /** The estimate field the stored estimates were read from. Null when none. */
  estimateReadId?: string | null;
  /** True once a Jira sync has read the epics, so an empty list means none are open or were updated in the history window. */
  epicsSynced?: boolean;
  /** OAuth client ID of the Google Desktop app. "" when none is saved. */
  googleClientId: string;
  /** Free text for the model that drafts Jira tasks. "" = none. */
  taskHow: string;
  /** Jira summary template with {title}, {details}, {meeting}, {date}, {owner} placeholders. */
  taskTitle: string;
  /** Jira description template, same placeholders. Blank lines separate paragraphs. */
  taskBody: string;
  /** Default Jira project key for new drafts. "" = the first configured project. */
  taskProject: string;
  /** Who the lead is, set once. Only tasks assigned to them get a checkbox. null/missing = not set yet. */
  me?: { memberId: number | null; name: string } | null;
  /** Default Jira issue type name for new drafts. */
  taskType: string;
  /** Language of drafted tasks: the meeting's own, Hebrew or English. */
  taskLang: TaskLang;
  /** True once Google ended a sign-in that had worked. Shown as "Sign-in expired" until the next sign-in. */
  googleExpired?: boolean;
  /** The lead's own private repository for approved brain notes, "owner/repo". "" = Brain is off. */
  brainRepo?: string;
  /** The GitHub host the repository was saved for. Brain is off while githubHost differs. */
  brainHost?: string;
  /** The lead confirmed a repository that everyone in the company can see. */
  brainInternal?: boolean;
  /** Today items snoozed: item id -> the day it was snoozed. It is hidden on that day only. */
  todaySnooze?: Record<string, string>;
}
export type SecretName = "jiraToken" | "githubToken" | "llmKey" | "googleSecret" | "googleRefresh" | "googleAccess";

export const MEETING_KINDS = ["retro", "planning", "oneonone", "outside", "other"] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number];
export interface Meeting {
  id: number;
  title: string;
  day: string;
  /** Local HH:MM a recording started. "" for imported files and older meetings. */
  time?: string;
  kind: MeetingKind;
  /** Length, 0 when the transcript has no times. */
  seconds: number;
  /** "" until one is made. */
  summary: string;
  /** Parts of the transcript the model could not summarise. */
  missed: number;
  /** The list the last summary could not write, or "". */
  unwritten: "" | "change" | "question";
  /** The team member a 1:1 is with. Null for other kinds, and once the member is deleted. */
  withId?: number | null;
  /** Their name at the time, kept when the member is deleted. "" for other kinds. */
  withName?: string;
  /** True once the lead has changed the summary by hand. Absent or 0 for a summary Troop wrote. */
  summaryEdited?: boolean | number;
  /** 1 when some part's tasks could not be read by the last summary. Absent or 0 otherwise. */
  tasksUnread?: number;
}
/** A heading on the transcript: where a topic starts, and what it is called. */
export interface Topic {
  startSec: number;
  title: string;
}
/** One voice the transcription tool told apart. Two voices may be the same person. */
export interface Voice {
  id: number;
  meetingId: number;
  /** What the file called it, such as "Speaker 1". "" when the tool could not tell. */
  label: string;
  memberId: number | null;
  /** Typed name for someone outside the team; also kept when a linked person is deleted. */
  name: string;
  /** Named by Troop from the voice, not yet checked by the lead. 0 or 1 in the database. */
  suggested: boolean | number;
  /** The guest this voice is named after, when the name is one kept in the guest list. */
  guestId?: number | null;
}
/** What a voice sounds like: a vector from the voice model, kept on this computer only. Never sent anywhere. */
export interface VoicePrint {
  print: number[];
  /** How long the voice was heard, in seconds. */
  seconds: number;
}
export interface MeetingLine {
  n: number;
  voiceId: number;
  /** Seconds from the start, null when the transcript has no times. */
  at: number | null;
  text: string;
  /** The words as first written, once the lead has fixed them. Absent when never fixed. */
  originalText?: string;
}
export const POINT_KINDS = ["change", "question", "todo", "decision"] as const;
export type PointKind = (typeof POINT_KINDS)[number];
/** suggested: Troop's, not yet looked at. checked: the lead has ticked it. dismissed: the lead has taken it off. */
export type PointState = "suggested" | "checked" | "dismissed";
/** no_owner: a task with nobody to do it. possible_duplicate: it may say what another point says. */
export type PointFlag = "no_owner" | "possible_duplicate";
export interface MeetingPoint {
  id: number;
  meetingId: number;
  kind: PointKind;
  text: string;
  voiceId: number | null;
  /** A team member given a hand-written task; null when it went to a voice or to nobody. */
  memberId: number | null;
  /** Their name at the time, kept when the person is deleted. "" when none. */
  owner: string;
  /** Transcript line it came from. */
  line: number | null;
  /** Written by the model, so a new summary replaces it. */
  auto: boolean;
  done: boolean;
  /** The lead's own claim: true = mine, false = not mine, null = automatic (decided by the owner field). */
  mine?: boolean | null;
  /** Absent or "suggested" until the lead checks or dismisses it. */
  state?: PointState;
  /** The Knowledge note saved from a decision. Null or absent when none. */
  noteId?: number | null;
  /** Day the task is due, "YYYY-MM-DD". Null or absent when none. */
  due?: string | null;
  flag?: PointFlag | null;
  /** The point this one repeats. Null when it repeats none, or its target was deleted. */
  duplicateOf?: number | null;
  /** What Troop first wrote, kept once a person edits the point. Null or absent when never edited. */
  original?: {
    text: string;
    voiceId: number | null;
    memberId: number | null;
    owner: string;
    due: string | null;
  } | null;
}
/** The sound of a meeting. It stays on this computer; see meetings/recording.ts. */
export interface Recording {
  meetingId: number;
  /**
   * recording: sound is still coming in, or the browser went away. saved: complete, not transcribed yet.
   * working: being transcribed. failed: that went wrong. done: the transcript is there.
   */
  state: "recording" | "saved" | "working" | "failed" | "done";
  /** How many people spoke, 0 = find out. */
  people: number;
  stage: string;
  share: number;
  message: string;
}
/** A transcript as read from a file. `voice` is an index into `voices`. */
export interface Transcript {
  voices: string[];
  lines: { voice: number; at: number | null; text: string }[];
  seconds: number;
  /** Per voice, in the same order as `voices`. Only from the transcription, never from a file. */
  prints?: (VoicePrint | null)[];
}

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
  /** Development started, else review started. */
  startedAt: string | null;
  doneAt: string | null;
  /** dev status -> first linked PR ready for review (or review status when no PR is linked) */
  devDays: number | null;
  /** PR opened, or first ready when opened as a draft -> merged (or review status -> done when no PR is linked) */
  reviewDays: number | null;
  /** dev status -> done */
  cycleDays: number | null;
  /** When the move into the current run of blocked statuses happened. null when not blocked. */
  blockedSince: string | null;
  /** Working days so far for issues started but not done. */
  ageDays: number | null;
}

export interface MemberStats {
  memberId: number;
  /** Finished tickets in the range. null when no Jira account is linked, so there is no count to give. */
  doneIssues: number | null;
  /** Finished work in the team's unit, estimated days or tickets. null when no Jira account is linked. */
  donePoints: number | null;
  dev: Dist;
  review: Dist;
  cycle: Dist;
  /** PR ready for review (else opened) -> first review by someone else at or after that */
  firstReview: Dist;
  /** Merged pull requests in the range. null when no GitHub login is linked or GitHub has not been read. */
  mergedPulls: number | null;
  /** Merged pull requests in the range that have activity read from GitHub. */
  readPulls: number;
  medianPullSize: number | null;
  /** Days the person was in, within both the range and the Jira history. */
  availableDays: number;
  /** Work finished on those days / availableDays; null when there is not enough data */
  pointsPerDay: number | null;
  inProgress: IssueFlow[];
}

/** Review figures for one active member, from GitHub activity. Hours are working hours (days off excluded). */
export interface ReviewFigures {
  memberId: number;
  githubLogin: string;
  /** Other people's pull requests they reviewed in the range. */
  reviewsGiven: number;
  /** Hours from a request to the reviewer's first review. */
  response: Dist;
  /** The answered requests behind `response`, in hours. */
  responseHours: number[];
  commentsGiven: number;
  commentsReceived: number;
  /** Requests in the range that were never answered on a merged or closed pull request. */
  unanswered: number;
  /** Their pull requests closed in the range. */
  closed: number;
  /** Hours from ready (or open) to close, split by who the pull waited for. */
  hours: { reviewer: number; author: number; checks: number };
  /** Closed pull requests with any check result known. */
  checksKnown: number;
  /** Rounds of changes requested by others. */
  rounds: number;
  pullsWithChanges: number;
}
/** Review figures of a team: the same numbers summed over its people, without who they belong to. */
export type ReviewTotals = Omit<ReviewFigures, "memberId" | "githubLogin">;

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
  /** Points already assigned in the sprint, not done. Null when the person has no Jira account, so it is unknown. */
  assigned: number | null;
  /** "own" history, or "team" average when the person has too little history, "none" when nobody has. */
  basis: "own" | "team" | "none";
}
export interface SprintPlan {
  start: string;
  end: string;
  members: MemberPlan[];
  low: number;
  likely: number;
  high: number;
  /** Open sprint work in the team's unit, including `others`. */
  assigned: number;
  /** Open sprint work with no assignee at all. */
  unassigned: number;
  /** The part of `assigned` held by people not linked to an active member. */
  others: number;
}
