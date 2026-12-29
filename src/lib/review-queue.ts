/** What the Reviews screen lists. Pure: data in, numbers and logins out, no words. */
import { loginKey, workingDaysBetween } from "./metrics";
import { lastCommit, standing } from "./today";
import type { PullActivity, PullRequest, Snapshot } from "./types";

export type QueueState = "unread" | "failing" | "changes" | "ready" | "waiting";

export interface QueueRow {
  pull: PullRequest;
  state: QueueState;
  tone: "warn" | "ok" | "mut";
  /** Who is asked and has not reviewed, else who reviewed last. A login, or null for nobody. */
  reviewer: string | null;
  /** Who asked for changes and has not been asked again. Set in the changes state only. */
  changer: string | null;
  /** Working days since it was ready for review, or opened. */
  days: number;
  approvers: string[];
  /** How many people's approval is in play: approved, asked for changes, or still asked. */
  need: number;
}

const since = (p: PullRequest) => p.readyAt ?? p.createdAt;

/** Logins still asked: a request not taken back, with no review by that person at or after it. */
function pendingReviewers(activity: PullActivity): string[] {
  const open = activity.requests
    .filter(
      (q) =>
        !q.removedAt &&
        !activity.reviews.some(
          (r) => loginKey(r.author) === loginKey(q.reviewer) && Date.parse(r.at) >= Date.parse(q.at),
        ),
    )
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return [...new Map(open.map((q) => [loginKey(q.reviewer), q.reviewer])).values()];
}

/** Every open pull request that is not a draft, the longest waiting first. */
export function reviewQueue(s: Snapshot, activity: PullActivity[], now: Date = new Date()): QueueRow[] {
  const byPull = new Map(activity.map((a) => [a.pullId, a]));
  return s.pulls
    .filter((p) => !p.closedAt && !p.mergedAt && !p.draft)
    .sort((a, b) => Date.parse(since(a)) - Date.parse(since(b)))
    .map((pull): QueueRow => {
      const a = byPull.get(pull.id);
      const days = workingDaysBetween(s, null, since(pull), now.toISOString());
      if (!a)
        return {
          pull,
          state: "unread",
          tone: "mut",
          reviewer: null,
          changer: null,
          days,
          approvers: [],
          need: 0,
        };

      const pending = pendingReviewers(a);
      const asked = new Set(pending.map(loginKey));
      const { approvers, changers } = standing(pull, a);
      const changer = changers.find((x) => !asked.has(loginKey(x))) ?? null;
      const latest = [...a.reviews]
        .sort((x, y) => Date.parse(x.at) - Date.parse(y.at))
        .findLast((r) => loginKey(r.author) !== loginKey(pull.author));
      const last = lastCommit(a);
      const state: QueueState =
        last?.checks === "failed" || (last?.runs?.failed ?? 0) > 0
          ? "failing"
          : changer
            ? "changes"
            : approvers.length > 0 && pending.length === 0
              ? "ready"
              : "waiting";
      const tone = state === "ready" ? "ok" : state === "waiting" && days < 2 ? "mut" : "warn";
      return {
        pull,
        state,
        tone,
        reviewer: pending[0] ?? latest?.author ?? null,
        changer: state === "changes" ? changer : null,
        days,
        approvers,
        need: new Set([...approvers, ...changers, ...pending].map(loginKey)).size,
      };
    });
}
