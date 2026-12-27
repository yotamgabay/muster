/**
 * The rows Ask Shlomi shows for work: one row per piece of work. A ticket and the pull requests that name its key are
 * one row; a pull request with no ticket in the answer is a row of its own. Pure and client-safe.
 */
import type { PullItem, State, TicketItem } from "./ask";
import type { Response } from "./ask-panel";

type Names = { id: number; name: string }[];

export interface Row {
  /** "ticket-KEY" for a ticket (with its pull requests), else "pull-ID". Also the row's data-row. */
  id: string;
  state: State;
  ticket?: TicketItem;
  /**
   * The row's pull requests: those joined to the ticket, in the order the answer gave them; or, for a row of its own,
   * the one pull request.
   */
  pulls: PullItem[];
  memberId: number | null;
  title: string;
  day: string | null;
  /** Whole working days in the state (see ask.ts). null when unknown. */
  days: number | null;
  from: "jira" | "github" | "both";
}

/** Blocked first, then in progress, then finished. */
const RANK: Record<State, number> = { blocked: 0, inProgress: 1, finished: 2 };

const isWork = (what: string): boolean => what === "tickets" || what === "pulls";

/**
 * The work rows of an answer, ordered: blocked, in progress, finished; then by person name (nobody last); then by key.
 * Days are never used to order.
 */
export function workRows(response: Response, names: Names): Row[] {
  const tickets: TicketItem[] = [];
  const pulls: PullItem[] = [];
  for (const part of response.parts) {
    for (const item of part.answer.items) {
      if (item.kind === "ticket") tickets.push(item);
      else if (item.kind === "pull") pulls.push(item);
    }
  }

  const ticketKeys = new Set(tickets.map((t) => t.key.toUpperCase()));
  const joined = new Map<string, PullItem[]>();
  const alone: PullItem[] = [];
  for (const p of pulls) {
    const key = p.issueKey?.toUpperCase();
    if (key && ticketKeys.has(key)) {
      const list = joined.get(key);
      if (list) list.push(p);
      else joined.set(key, [p]);
    } else alone.push(p);
  }

  const rows: Row[] = [];
  for (const t of tickets) {
    const linked = joined.get(t.key.toUpperCase()) ?? [];
    const openPull = linked.find((p) => p.state === "inProgress");
    const state: State =
      t.state === "blocked" ? "blocked" : t.state === "inProgress" || openPull ? "inProgress" : "finished";
    // A finished ticket with an open pull request is in progress: its days and date are the pull request's.
    const inOpenPull = t.state === "finished" && openPull !== undefined;
    rows.push({
      id: `ticket-${t.key}`,
      state,
      ticket: t,
      pulls: linked,
      memberId: t.memberId,
      title: t.title,
      day: inOpenPull ? openPull.day : t.day,
      days: inOpenPull ? (openPull.days ?? null) : (t.days ?? null),
      from: linked.length > 0 || t.pull ? "both" : "jira",
    });
  }
  for (const p of alone) {
    rows.push({
      id: `pull-${p.id}`,
      state: p.state,
      pulls: [p],
      memberId: p.memberId,
      title: p.title,
      day: p.day,
      days: p.days ?? null,
      from: "github",
    });
  }

  const nameOf = new Map(names.map((n) => [n.id, n.name] as const));
  const personOf = (r: Row): string | null => (r.memberId === null ? null : (nameOf.get(r.memberId) ?? ""));
  const keyOf = (r: Row): string => r.ticket?.key ?? r.id.slice(r.id.indexOf("-") + 1);
  const cmpName = (a: string | null, b: string | null): number =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b);
  return rows.sort(
    (a, b) =>
      RANK[a.state] - RANK[b.state] ||
      cmpName(personOf(a), personOf(b)) ||
      keyOf(a).localeCompare(keyOf(b), "en", { numeric: true }),
  );
}

/** How many rows the answer shows: work rows once each, and one row per other item or review line. */
export function rowCount(response: Response): number {
  let n = 0;
  for (const part of response.parts) {
    if (isWork(part.answer.query.what)) continue;
    n += part.answer.query.what === "reviews" ? (part.answer.reviews?.rows.length ?? 0) : part.answer.items.length;
  }
  return n + workRows(response, []).length;
}
