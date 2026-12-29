/**
 * What Ask Shlomi says about an answer: one short sentence to open it, follow-up suggestions, and the plain text to
 * copy. Pure and client-safe. Every figure comes from the answer; nothing is ranked or scored.
 */
import { en } from "@/strings/en";
import type { Answer, State, TaskItem, TicketItem } from "./ask";
import { type Chips, type Part, type Response, type Sort, viewsFor } from "./ask-panel";
import { type Row, workRows } from "./ask-rows";
import { formatDay } from "./dates";
import { PRESENCE } from "./types";

type Names = { id: number; name: string }[];
/** The words of a sentence, in one language. English when none is given. */
type Words = typeof en.ask;

export type FollowUp = { kind: "stuck"; id: string; label: string } | { kind: "compare"; chips: Chips; label: string };

const STATE_ORDER: State[] = ["finished", "inProgress", "blocked"];

const isWork = (part: Part): boolean => part.answer.query.what === "tickets" || part.answer.query.what === "pulls";

const reviewTotal = (answer: Answer, pick: (r: NonNullable<Answer["reviews"]>["rows"][number]) => number): number =>
  (answer.reviews?.rows ?? []).reduce((sum, r) => sum + pick(r), 0);

/** The words for one part's figures, as they read in the opening sentence. Zero figures are left out. */
function wordsOf(answer: Answer, t: Words): string[] {
  const what = answer.query.what;
  if (what === "tasks") {
    const tasks = answer.items.filter((i): i is TaskItem => i.kind === "task");
    const finished = tasks.filter((task) => task.done).length;
    const open = tasks.length - finished;
    return [...(finished > 0 ? [t.finishedCount(finished)] : []), ...(open > 0 ? [t.openCount(open)] : [])];
  }
  if (what === "presence") {
    return PRESENCE.flatMap((status) => {
      const n = answer.items.filter((i) => i.kind === "presence" && i.status === status).length;
      return n > 0 ? [t.presenceDays(status, n)] : [];
    });
  }
  if (what === "meetings") {
    const tasks = answer.items.reduce((sum, i) => sum + (i.kind === "meeting" ? i.tasks.length : 0), 0);
    const words = answer.items.length > 0 ? [t.meetingCount(answer.items.length)] : [];
    return tasks > 0 ? [...words, t.taskCount(tasks)] : words;
  }
  const given = reviewTotal(answer, (r) => r.reviewsGiven);
  const comments = reviewTotal(answer, (r) => r.commentsGiven);
  const unanswered = reviewTotal(answer, (r) => r.unanswered);
  return [
    ...(given > 0 ? [t.reviewsGiven(given)] : []),
    ...(comments > 0 ? [t.commentsGiven(comments)] : []),
    ...(unanswered > 0 ? [t.unanswered(unanswered)] : []),
  ];
}

/** Only open work is asked for: open tickets or pull requests as they stand now, or a quiet filter. */
export function openOnly(answer: Answer): boolean {
  const { what, states, quietDays } = answer.query;
  if (what !== "tickets" && what !== "pulls") return false;
  if (answer.notes.some((n) => n.code === "currentOnly")) return false;
  return states.length === 0 ? quietDays !== null : !states.includes("finished");
}

/**
 * The sentence for a sorted answer: the one row with its figure ("Dana Cohen: longest ORB-12, 14 working days."), or how
 * many rows there are ("Team: 5 longest."). With no row that can be measured, it says so.
 */
function sortedSentence(rows: Row[], sort: Sort, head: string, t: Words, locale: string): string {
  const word = t.sortWord[sort];
  if (rows.length === 0) return sort === "recent" ? t.nothingFound : t.noStartDate;
  if (rows.length > 1) return t.sortedMany(head, rows.length, word);
  const [row] = rows;
  if (!row) return t.nothingFound;
  const name = row.ticket ? row.ticket.key : row.title;
  const day = (d: string) => formatDay(d, undefined, locale);
  const extra =
    sort === "longest"
      ? `, ${t.workingDays(row.worked ?? 0)}`
      : sort === "oldest"
        ? row.started
          ? t.startedExtra(day(row.started))
          : ""
        : row.day
          ? `, ${day(row.day)}`
          : "";
  return t.sortedOne(head, sort, name, extra);
}

/**
 * The one sentence that opens an answer: "Ana Levi: 2 finished, 1 blocked." Work is counted in rows, so a ticket and
 * its pull requests count once. A part with no data says so; a part whose account is not linked for everyone chosen
 * says that, never zero. With nothing to count, the sentence says nothing was found (or nothing is open now).
 */
export function summary(
  response: Response,
  who: Chips["who"],
  members: Names,
  t: Words = en.ask,
  locale = "en-GB",
): string {
  const names = new Map(members.map((m) => [m.id, m.name] as const));
  const chosen = who === "team" ? members.map((m) => m.id) : who;
  const known = chosen.flatMap((id) => (names.has(id) ? [names.get(id) ?? ""] : []));
  const head = who === "team" ? t.team : known.length > 0 ? t.and(known) : "";
  const sentences: string[] = [];
  const counted: Part[] = [];
  const noDataParts: Part[] = [];
  const offParts: Part[] = [];
  for (const part of response.parts) {
    const { answer } = part;
    if (answer.notes.some((n) => n.code === "notConnected")) {
      offParts.push(part);
      continue;
    }
    if (answer.notes.some((n) => n.code === "noData")) {
      noDataParts.push(part);
      continue;
    }
    const notLinked = answer.notes.find((n) => n.code === "notLinked");
    if (notLinked && chosen.length > 0 && chosen.every((id) => notLinked.memberIds?.includes(id))) {
      const account = part.source === "Jira" ? t.jiraAccount : t.githubLogin;
      sentences.push(t.notLinked(head, who === "team" || chosen.length === 1, account));
      continue;
    }
    counted.push(part);
  }
  const gaps: string[] = [];
  if (noDataParts.length > 0) gaps.push(t.noData(noDataParts.map((p) => p.source)));
  if (offParts.length > 0) gaps.push(t.noGithub);
  if (gaps.length > 0 && noDataParts.length + offParts.length === response.parts.length) return gaps.join(" ");
  sentences.unshift(...gaps);

  const work = counted.filter(isWork);
  if (response.sort && work.length > 0) {
    const rows = workRows({ ...response, parts: work }, members);
    // Only a sort with no work at all says nothing was found; a sort with work that cannot be measured says why.
    if (rows.length === 0 && workRows({ ...response, parts: work, sort: null, limit: null }, members).length === 0) {
      return [...sentences, t.nothingFound].join(" ");
    }
    return [...sentences, sortedSentence(rows, response.sort, head, t, locale)].join(" ");
  }

  const phrases: string[] = [];
  if (work.length > 0) {
    const rows = workRows({ ...response, parts: work }, members);
    const count = (st: State) => rows.filter((r) => r.state === st).length;
    const words = STATE_ORDER.filter((st) => count(st) > 0).map((st) => t.stateCount(count(st), st));
    if (words.length > 0) phrases.push(words.join(", "));
  }
  for (const part of counted.filter((p) => !isWork(p))) {
    const words = wordsOf(part.answer, t);
    if (words.length > 0) phrases.push(words.join(", "));
  }

  if (phrases.length > 0) return `${head}: ${phrases.join("; ")}.`;
  if (sentences.length > 0) return sentences.join(" ");
  const nothingOpen = response.parts.length > 0 && response.parts.every((p) => openOnly(p.answer));
  return nothingOpen ? t.nothingOpen : t.nothingFound;
}

/**
 * Up to two follow-ups from the answer. "Why is X stuck" for the blocked ticket with the earliest day.
 * "Compare" only when exactly one person is chosen: the next active member in name order, wrapping.
 */
export function followUps(chips: Chips, response: Response, members: Names, t: Words = en.ask): FollowUp[] {
  const out: FollowUp[] = [];
  // A sorted answer offers only a ticket that its rows show, so the button always finds it on screen.
  const blocked: TicketItem[] = response.sort
    ? workRows(response, members).flatMap((r) => (r.ticket?.state === "blocked" ? [r.ticket] : []))
    : response.parts
        .flatMap((p) => p.answer.items)
        .filter((i): i is TicketItem => i.kind === "ticket" && i.state === "blocked");
  const stuck = blocked.reduce<TicketItem | null>(
    (best, i) => (best === null || (i.day ?? "9999") < (best.day ?? "9999") ? i : best),
    null,
  );
  if (stuck) out.push({ kind: "stuck", id: `ticket-${stuck.key}`, label: t.stuck(stuck.key) });

  if (Array.isArray(chips.who) && chips.who.length === 1) {
    const me = chips.who[0];
    const sorted = [...members].sort((a, b) => a.name.localeCompare(b.name));
    const at = sorted.findIndex((m) => m.id === me);
    const next = at === -1 ? undefined : sorted[(at + 1) % sorted.length];
    if (me !== undefined && next && next.id !== me) {
      out.push({
        kind: "compare",
        // Two people side by side: not sorted, so each person's rows show, not one row of one of them.
        chips: {
          ...chips,
          who: [me, next.id],
          view: viewsFor(chips.what).includes("sideBySide") ? "sideBySide" : "list",
          sort: null,
          limit: null,
        },
        label: t.compare(next.name),
      });
    }
  }
  return out.slice(0, 2);
}

/** The sentence, then one line per work row, other item and review row, with the https links when there are any. */
export function asText(
  sentence: string,
  response: Response,
  members: Names,
  t: Words = en.ask,
  locale = "en-GB",
): string {
  const names = new Map(members.map((m) => [m.id, m.name] as const));
  const who = (id: number | null): string => (id === null ? t.nobody : (names.get(id) ?? t.formerMember));
  const link = (url: string): string => (/^https:\/\//.test(url) ? ` ${url}` : "");
  const on = (day: string | null): string => (day ? `, ${formatDay(day, undefined, locale)}` : "");
  const lines: string[] = [sentence];
  // One line per row the screen shows, so a ticket and its pull requests are one line, with every https link once.
  for (const r of workRows(response, members)) {
    const title = r.ticket ? `${r.ticket.key} ${r.title}` : r.title;
    // A sorted answer copies each row's working days; an unsorted one copies the ticket's status when it still matches.
    const days = response.sort && r.worked !== null ? `, ${t.workingDays(r.worked)}` : "";
    const status = !response.sort && r.ticket && r.ticket.state === r.state ? `, ${r.ticket.status}` : "";
    const urls = [r.ticket?.url, r.ticket?.pull?.url, ...r.pulls.map((p) => p.url)];
    const links = [...new Set(urls)].map((url) => link(url ?? "")).join("");
    lines.push(`- ${title}: ${who(r.memberId)}, ${t.state[r.state]}${status}${days}${links}`);
  }
  if (response.sort) return lines.join("\n");
  for (const part of response.parts) {
    for (const i of part.answer.items) {
      if (i.kind === "ticket" || i.kind === "pull") continue;
      if (i.kind === "presence") {
        lines.push(`- ${who(i.memberId)}: ${t.word(i.status)}${on(i.day)}`);
      } else if (i.kind === "task") {
        lines.push(`- ${i.text}: ${i.who || who(i.memberId)}, ${i.done ? t.done : t.open}${on(i.day)}`);
      } else {
        lines.push(`- ${i.title}${i.tasks.length > 0 ? `: ${t.toDo(i.tasks.length)}` : ""}${on(i.day)}`);
      }
    }
    for (const r of part.answer.reviews?.rows ?? []) {
      lines.push(
        `- ${who(r.memberId)}: ${t.reviewsGiven(r.reviewsGiven)}, ${t.commentsGiven(r.commentsGiven)}, ${t.commentsReceived(r.commentsReceived)}, ${t.unanswered(r.unanswered)}`,
      );
    }
  }
  return lines.join("\n");
}
