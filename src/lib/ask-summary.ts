/**
 * What Ask Shlomi says about an answer: one sentence to open it, count tiles that filter it, follow-up suggestions,
 * and the plain text to copy. Pure and client-safe. Every figure comes from the answer; nothing is ranked or scored.
 */
import type { Answer, Item, State, TicketItem } from "./ask";
import { type Chips, type Part, type Response, viewsFor } from "./ask-panel";
import { formatDay } from "./dates";
import { PRESENCE } from "./types";

type Names = { id: number; name: string }[];

export interface Tile {
  id: string;
  source: Part["source"];
  /** What the tile counts: a state, a presence status, "open" or a review figure. */
  key: string;
  count: number;
  label: string;
}

export type FollowUp = { kind: "stuck"; id: string; label: string } | { kind: "compare"; chips: Chips; label: string };

const STATE_ORDER: State[] = ["finished", "inProgress", "blocked"];
const STATE_WORD: Record<State, string> = { finished: "finished", inProgress: "in progress", blocked: "blocked" };
const NOUN: Record<Answer["query"]["what"], string> = {
  tickets: "tickets",
  pulls: "pull requests",
  tasks: "tasks",
  presence: "",
  meetings: "",
  reviews: "",
};

const plural = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

/** Items per state. A task is finished when done, and open otherwise. */
function countStates(items: Item[]): Record<State, number> {
  const out: Record<State, number> = { finished: 0, inProgress: 0, blocked: 0 };
  for (const i of items) {
    if (i.kind === "ticket" || i.kind === "pull") out[i.state]++;
    else if (i.kind === "task") out[i.done ? "finished" : "inProgress"]++;
  }
  return out;
}

const reviewTotal = (answer: Answer, pick: (r: NonNullable<Answer["reviews"]>["rows"][number]) => number): number =>
  (answer.reviews?.rows ?? []).reduce((sum, r) => sum + pick(r), 0);

/** The words for one part's figures, as they read in the opening sentence. Zero figures are left out. */
function wordsOf(answer: Answer): string[] {
  const what = answer.query.what;
  if (what === "tickets" || what === "pulls" || what === "tasks") {
    const counts = countStates(answer.items);
    return STATE_ORDER.filter((st) => counts[st] > 0).map(
      (st) => `${counts[st]} ${what === "tasks" && st === "inProgress" ? "open" : STATE_WORD[st]}`,
    );
  }
  if (what === "presence") {
    return PRESENCE.flatMap((status) => {
      const n = answer.items.filter((i) => i.kind === "presence" && i.status === status).length;
      return n > 0 ? [plural(n, `${status} day`)] : [];
    });
  }
  if (what === "meetings") {
    const tasks = answer.items.reduce((sum, i) => sum + (i.kind === "meeting" ? i.tasks.length : 0), 0);
    const words = answer.items.length > 0 ? [plural(answer.items.length, "meeting")] : [];
    return tasks > 0 ? [...words, plural(tasks, "task")] : words;
  }
  const given = reviewTotal(answer, (r) => r.reviewsGiven);
  const comments = reviewTotal(answer, (r) => r.commentsGiven);
  const unanswered = reviewTotal(answer, (r) => r.unanswered);
  return [
    ...(given > 0 ? [`${plural(given, "review")} given`] : []),
    ...(comments > 0 ? [`${plural(comments, "comment")} given`] : []),
    ...(unanswered > 0 ? [`${unanswered} unanswered`] : []),
  ];
}

/** One part's phrase: "tickets 3 finished, 1 blocked", or "" when there is nothing to count. */
function phraseOf(part: Part): string {
  const words = wordsOf(part.answer);
  if (words.length === 0) return "";
  const noun = NOUN[part.answer.query.what];
  return noun ? `${noun} ${words.join(", ")}` : words.join(", ");
}

/**
 * The sentence that opens an answer. "Team: tickets 3 finished, 1 blocked; pull requests 2 in progress."
 * A part with no data says so; a part whose account is not linked for everyone chosen says that, never zero.
 */
export function summary(response: Response, who: Chips["who"], members: Names): string {
  const names = new Map(members.map((m) => [m.id, m.name] as const));
  const chosen = who === "team" ? members.map((m) => m.id) : who;
  const head =
    who === "team" ? "Team" : chosen.flatMap((id) => (names.has(id) ? [names.get(id) ?? ""] : [])).join(" and ");
  const sentences: string[] = [];
  const phrases: string[] = [];
  for (const part of response.parts) {
    const { answer } = part;
    if (answer.notes.some((n) => n.code === "noData")) {
      sentences.push(`${part.source} has no data for this question yet.`);
      continue;
    }
    const notLinked = answer.notes.find((n) => n.code === "notLinked");
    if (notLinked && chosen.length > 0 && chosen.every((id) => notLinked.memberIds?.includes(id))) {
      const account = part.source === "Jira" ? "Jira account" : "GitHub login";
      const verb = who === "team" || chosen.length === 1 ? "has" : "have";
      sentences.push(`${head} ${verb} no ${account} linked.`);
      continue;
    }
    const phrase = phraseOf(part);
    if (phrase) phrases.push(phrase);
  }
  if (phrases.length > 0) sentences.unshift(`${head}: ${phrases.join("; ")}.`);
  else if (sentences.length === 0) sentences.push(`${head}: nothing to show.`);
  return sentences.join(" ");
}

/** The count tiles: per source and state, never added across sources. Zero tiles are left out. */
export function tiles(response: Response): Tile[] {
  const out: Tile[] = [];
  for (const part of response.parts) {
    const { answer, source } = part;
    const what = answer.query.what;
    const add = (key: string, count: number, label: string) => {
      if (count > 0) out.push({ id: `${what}-${key}`, source, key, count, label });
    };
    if (what === "tickets" || what === "pulls" || what === "tasks") {
      const counts = countStates(answer.items);
      if (what === "tickets") {
        add("finished", counts.finished, plural(counts.finished, "finished ticket"));
        add("inProgress", counts.inProgress, `${plural(counts.inProgress, "ticket")} in progress`);
        add("blocked", counts.blocked, plural(counts.blocked, "blocked ticket"));
      } else if (what === "pulls") {
        add("finished", counts.finished, plural(counts.finished, "finished pull request"));
        add("inProgress", counts.inProgress, `${plural(counts.inProgress, "pull request")} in progress`);
      } else {
        add("finished", counts.finished, plural(counts.finished, "finished task"));
        add("inProgress", counts.inProgress, plural(counts.inProgress, "open task"));
      }
    } else if (what === "presence") {
      for (const status of PRESENCE) {
        const n = answer.items.filter((i) => i.kind === "presence" && i.status === status).length;
        add(status, n, plural(n, `${status} day`));
      }
    } else if (what === "meetings") {
      const n = answer.items.filter((i) => i.kind === "meeting" && i.tasks.some((t) => !t.done)).length;
      add("open", n, `${plural(n, "meeting")} with open tasks`);
    } else {
      const given = reviewTotal(answer, (r) => r.reviewsGiven);
      add("given", given, `${plural(given, "review")} given`);
      const unanswered = reviewTotal(answer, (r) => r.unanswered);
      add("unanswered", unanswered, `${unanswered} unanswered`);
    }
  }
  return out;
}

/** The answer kept to one tile: only that tile's part, and its rows that match. An unknown or null id changes nothing. */
export function filterResponse(response: Response, tileId: string | null): Response {
  if (tileId === null) return response;
  const tile = tiles(response).find((t) => t.id === tileId);
  if (!tile) return response;
  const parts = response.parts
    .filter((p) => p.source === tile.source)
    .map((p) => ({ ...p, answer: keepFor(p.answer, tile.key) }));
  return { ...response, parts };
}

function keepFor(answer: Answer, key: string): Answer {
  const what = answer.query.what;
  if (what === "reviews") {
    const rows = (answer.reviews?.rows ?? []).filter((r) => (key === "given" ? r.reviewsGiven : r.unanswered) > 0);
    return { ...answer, reviews: answer.reviews ? { ...answer.reviews, rows } : null };
  }
  const items = answer.items.filter((i) => {
    if (what === "meetings") return i.kind === "meeting" && i.tasks.some((t) => !t.done);
    if (what === "presence") return i.kind === "presence" && i.status === key;
    if (what === "tasks") return i.kind === "task" && (i.done ? "finished" : "inProgress") === key;
    return (i.kind === "ticket" || i.kind === "pull") && i.state === key;
  });
  return { ...answer, items };
}

/**
 * Up to two follow-ups from the answer. "Why is X stuck" for the blocked ticket with the earliest day.
 * "Compare" only when exactly one person is chosen: the next active member in name order, wrapping.
 */
export function followUps(chips: Chips, response: Response, members: Names): FollowUp[] {
  const out: FollowUp[] = [];
  const blocked = response.parts
    .flatMap((p) => p.answer.items)
    .filter((i): i is TicketItem => i.kind === "ticket" && i.state === "blocked");
  const stuck = blocked.reduce<TicketItem | null>(
    (best, i) => (best === null || (i.day ?? "9999") < (best.day ?? "9999") ? i : best),
    null,
  );
  if (stuck) out.push({ kind: "stuck", id: `ticket-${stuck.key}`, label: `Why is ${stuck.key} stuck?` });

  if (Array.isArray(chips.who) && chips.who.length === 1) {
    const me = chips.who[0];
    const sorted = [...members].sort((a, b) => a.name.localeCompare(b.name));
    const at = sorted.findIndex((m) => m.id === me);
    const next = at === -1 ? undefined : sorted[(at + 1) % sorted.length];
    if (me !== undefined && next && next.id !== me) {
      out.push({
        kind: "compare",
        chips: {
          ...chips,
          who: [me, next.id],
          view: viewsFor(chips.what).includes("sideBySide") ? "sideBySide" : "list",
        },
        label: `Compare with ${next.name}`,
      });
    }
  }
  return out.slice(0, 2);
}

const STATE_TEXT: Record<State, string> = { finished: "finished", inProgress: "in progress", blocked: "blocked" };

/** The sentence, then one line per item and review row: the person, the state and the https link when there is one. */
export function asText(sentence: string, response: Response, members: Names): string {
  const names = new Map(members.map((m) => [m.id, m.name] as const));
  const who = (id: number | null): string => (id === null ? "Nobody" : (names.get(id) ?? "Former member"));
  const link = (url: string): string => (/^https:\/\//.test(url) ? ` ${url}` : "");
  const on = (day: string | null): string => (day ? `, ${formatDay(day)}` : "");
  const lines: string[] = [sentence];
  for (const part of response.parts) {
    for (const i of part.answer.items) {
      if (i.kind === "ticket") {
        lines.push(`- ${i.key} ${i.title}: ${who(i.memberId)}, ${STATE_TEXT[i.state]}, ${i.status}${link(i.url)}`);
      } else if (i.kind === "pull") {
        lines.push(`- ${i.title}: ${who(i.memberId)}, ${STATE_TEXT[i.state]}${link(i.url)}`);
      } else if (i.kind === "presence") {
        lines.push(`- ${who(i.memberId)}: ${i.status}${on(i.day)}`);
      } else if (i.kind === "task") {
        lines.push(`- ${i.text}: ${i.who || who(i.memberId)}, ${i.done ? "done" : "open"}${on(i.day)}`);
      } else {
        lines.push(`- ${i.title}${i.tasks.length > 0 ? `: ${i.tasks.length} to do` : ""}${on(i.day)}`);
      }
    }
    for (const r of part.answer.reviews?.rows ?? []) {
      lines.push(
        `- ${who(r.memberId)}: ${r.reviewsGiven} reviews given, ${r.commentsGiven} comments given, ${r.commentsReceived} comments received, ${r.unanswered} unanswered`,
      );
    }
  }
  return lines.join("\n");
}
