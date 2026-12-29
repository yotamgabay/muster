/**
 * The Ask Shlomi panel's chips: what a question asks about, checked and turned into questions for the answer engine
 * in ask.ts. Pure and client-safe: no database, and the clock only comes in as `now`.
 */
import {
  type Answer,
  type AnswerData,
  answer,
  parseQuery,
  STATES,
  STATES_FOR,
  type State,
  VIEWS,
  VIEWS_FOR,
  type View,
  WHATS,
  type What,
} from "./ask";
import { addDays, isDay, toDay } from "./dates";
import { isWorkingDay } from "./metrics";
import type { Snapshot } from "./types";

/** A question was handed over to the Ask screen (see ask-recent.ts). Dispatched on window. */
export const ASK_EVENT = "muster:ask";
/** Starts the tour of open items. Dispatched on window; the monkey listens. */
export const TOUR_EVENT = "muster:tour";

export const PERIODS = ["today", "d5", "d10", "d30", "d90", "sprint"] as const;
/** A period from one day to another, both inclusive. `to` null means until now. */
export interface PeriodRange {
  from: string;
  to: string | null;
}
export type Period = (typeof PERIODS)[number] | PeriodRange;
export const FILTERS = ["all", ...STATES, "quiet"] as const;
export type Filter = (typeof FILTERS)[number];
export const CHIP_WHATS = ["work", ...WHATS] as const;
/** The order of the rows: the longest or slowest work, the oldest start, or the most recent. */
export const SORTS = ["longest", "oldest", "recent"] as const;
export type Sort = (typeof SORTS)[number];
/** The subjects that can be sorted: work, tickets and pull requests. */
const SORT_WHATS: readonly string[] = ["work", "tickets", "pulls"];
const LIMIT_MAX = 100;

export interface Chips {
  /** "team" = every active member, and work nobody owns. Otherwise the chosen active members. */
  who: "team" | number[];
  what: "work" | What;
  period: Period;
  filter: Filter;
  view: View;
  /** Sorted work only. null or unset = not sorted. */
  sort?: Sort | null;
  /** How many rows a sort keeps, 1 to 100. null or unset = all of them. */
  limit?: number | null;
}

export const DEFAULT_CHIPS: Chips = { who: "team", what: "work", period: "d5", filter: "all", view: "list" };

/** "Quiet" means no update for this many working days. */
export const QUIET_DAYS = 3;
const MAX_BACK = 365;

/** The filters a subject can take. "work" is tickets and pull requests, so it takes the ticket states. */
export function filtersFor(what: Chips["what"]): Filter[] {
  const base: What = what === "work" ? "tickets" : what;
  const quiet = base === "tickets" || base === "pulls";
  return ["all", ...STATES_FOR[base], ...(quiet ? (["quiet"] as const) : [])];
}

/** The views a subject can be shown in. */
export function viewsFor(what: Chips["what"]): View[] {
  return [...(what === "work" ? VIEWS_FOR.tickets : VIEWS_FOR[what])];
}

/**
 * The views that make sense for these chips: side by side only for two or more people, and the chart for the team or
 * two or more people (never one person alone).
 */
export function viewChoices(chips: Chips): View[] {
  // A sorted answer is a list: side by side and the chart would not show the order.
  if (chips.sort) return ["list"];
  const several = Array.isArray(chips.who) && chips.who.length >= 2;
  return viewsFor(chips.what).filter((v) => {
    if (v === "sideBySide") return several;
    if (v === "chart") return chips.who === "team" || several;
    return true;
  });
}

/**
 * Resets a filter or view that the subject does not have to "all" or "list". A sort and a limit only stay for work,
 * tickets and pull requests; a sorted answer is always a list.
 */
export function fix(chips: Chips): Chips {
  const filter = filtersFor(chips.what).includes(chips.filter) ? chips.filter : "all";
  const view = viewsFor(chips.what).includes(chips.view) ? chips.view : "list";
  const sortable = SORT_WHATS.includes(chips.what);
  const sort = sortable ? chips.sort : undefined;
  const limit = sortable ? chips.limit : undefined;
  return { ...chips, filter, view: sort ? "list" : view, sort, limit };
}

/**
 * The start and end (inclusive) of a period. The working-day periods count today if it is a working day.
 * Never reaches back past 366 days. A range that ends in the future ends today.
 */
export function periodFor(period: Period, snapshot: Snapshot, now: Date): { start: string; end: string } {
  const today = toDay(now);
  const floor = addDays(today, -MAX_BACK);
  if (typeof period !== "string") {
    const end = period.to === null || period.to > today ? today : period.to;
    let start = floor;
    if (period.from > start) start = period.from;
    if (start > end) start = end;
    return { start, end };
  }
  const calendar = (n: number) => addDays(today, -(n - 1));
  const working = (n: number): string => {
    let found = 0;
    for (let i = 0; i <= MAX_BACK; i++) {
      const day = addDays(today, -i);
      if (isWorkingDay(snapshot, null, day) && ++found === n) return day;
    }
    return floor;
  };
  switch (period) {
    case "today":
      return { start: today, end: today };
    case "d5":
      return { start: working(5), end: today };
    case "d10":
      return { start: working(10), end: today };
    case "d30":
      return { start: calendar(30), end: today };
    case "d90":
      return { start: calendar(90), end: today };
    case "sprint": {
      const active = snapshot.sprints.find((x) => x.state === "active");
      const at = active?.startAt ? Date.parse(active.startAt) : Number.NaN;
      if (!Number.isFinite(at)) return periodFor("d10", snapshot, now);
      let start = toDay(new Date(at));
      if (start > today) start = today;
      if (start < floor) start = floor;
      return { start, end: today };
    }
  }
}

/** One part of an answer: the system it comes from, and the answer. */
export interface Part {
  source: "Jira" | "GitHub" | "Troop";
  answer: Answer;
}

/** An answer to the chips. A question that cannot be answered gives { error } instead (see respond). */
export interface Response {
  period: { start: string; end: string };
  parts: Part[];
  /** The sort asked for, or null. */
  sort?: Sort | null;
  /** The limit asked for, or null for all. */
  limit?: number | null;
  /** The day from which the answer is complete, when the period reaches further back than the history kept. */
  since?: string | null;
}

const SOURCE: Record<What, Part["source"]> = {
  tickets: "Jira",
  pulls: "GitHub",
  reviews: "GitHub",
  presence: "Troop",
  meetings: "Troop",
  tasks: "Troop",
};

/** The states and quiet flag for one subject, from the chosen filter. */
function filterInput(filter: Filter): { states: State[]; quiet: boolean } {
  if (filter === "quiet") return { states: [], quiet: true };
  if (filter === "all") return { states: [], quiet: false };
  return { states: [filter], quiet: false };
}

/**
 * Answers the chips. "work" gives a Jira part (tickets) and a GitHub part (pull requests); a blocked filter gives
 * tickets only. Each part is checked with parseQuery before it is answered. Numbers of parts are never added together.
 */
export function respond(input: Chips, data: AnswerData, now: Date): Response | { error: string } {
  const chips = fix(input);
  const members = data.snapshot.members;
  const period = periodFor(chips.period, data.snapshot, now);
  // A start earlier than the floor is cut to the floor: the answer then starts there, and says so.
  const requested = typeof chips.period === "string" ? null : chips.period.from;
  const clamped = requested !== null && requested < period.start;
  const { states, quiet } = filterInput(chips.filter);
  const wanted: { what: What; states: State[]; quiet: boolean }[] = [];
  if (chips.what === "work") {
    wanted.push({ what: "tickets", states, quiet });
    if (chips.filter !== "blocked") wanted.push({ what: "pulls", states, quiet });
  } else {
    wanted.push({ what: chips.what, states, quiet });
  }

  const parts: Part[] = [];
  for (const w of wanted) {
    const checked = parseQuery(
      {
        who: chips.who,
        what: w.what,
        period,
        states: w.states,
        ...(w.quiet ? { quietDays: QUIET_DAYS } : {}),
        view: chips.view,
      },
      members,
    );
    if (!checked.ok) return { error: checked.error };
    parts.push({ source: SOURCE[w.what], answer: answer(checked.query, data, now) });
  }

  // The start of history Troop has kept, for every part that is missing earlier days; a clamped start is one too.
  const kept = parts.flatMap((p) =>
    p.answer.notes.flatMap((n) => (n.code === "partialHistory" && n.since ? [n.since] : [])),
  );
  if (clamped) kept.push(period.start);
  const since =
    kept.length > 0
      ? kept.reduce((latest, d) => {
          if (d > latest) return d;
          return latest;
        })
      : null;
  return { period, parts, sort: chips.sort ?? null, limit: chips.limit ?? null, since };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const KEYS = ["who", "what", "period", "filter", "view", "sort", "limit"];

/** A period from the chips: a preset, or a range of two days (to may be null: until now). */
function periodIn(period: unknown): { period: Period } | { error: string } {
  if (typeof period === "string") {
    return (PERIODS as readonly unknown[]).includes(period)
      ? { period: period as Period }
      : { error: "Unknown period." };
  }
  if (!isObject(period)) return { error: "Unknown period." };
  const extra = Object.keys(period).find((k) => k !== "from" && k !== "to");
  if (extra !== undefined) return { error: `Unknown field "${extra}" in the period.` };
  const { from, to } = period;
  if (!isDay(from)) return { error: "The period start must be a day, as YYYY-MM-DD." };
  if (to !== null && !isDay(to)) return { error: "The period end must be a day, as YYYY-MM-DD, or null for now." };
  if (typeof to === "string" && from > to) return { error: "The period starts after it ends." };
  return { period: { from, to: typeof to === "string" ? to : null } };
}

/** Checks the chips from the URL or a form. Values only: who must still be active team members (see respond). */
export function parseChips(input: unknown): { chips: Chips } | { error: string } {
  if (!isObject(input)) return { error: "The question must be an object." };
  const extra = Object.keys(input).find((k) => !KEYS.includes(k));
  if (extra !== undefined) return { error: `Unknown field "${extra}".` };
  const { who, what, period: rawPeriod, filter, view, sort, limit } = input;

  let whoOut: Chips["who"];
  if (who === "team") whoOut = "team";
  else if (
    Array.isArray(who) &&
    who.length > 0 &&
    who.every((id) => typeof id === "number" && Number.isInteger(id) && id > 0)
  ) {
    whoOut = [...new Set<number>(who as number[])];
  } else return { error: "Choose the team or one or more people." };

  if (!(CHIP_WHATS as readonly unknown[]).includes(what)) return { error: "Unknown subject." };
  const checkedPeriod = periodIn(rawPeriod);
  if ("error" in checkedPeriod) return checkedPeriod;
  if (!(FILTERS as readonly unknown[]).includes(filter)) return { error: "Unknown filter." };
  if (!(VIEWS as readonly unknown[]).includes(view)) return { error: "Unknown view." };

  const out: Chips = {
    who: whoOut,
    what: what as Chips["what"],
    period: checkedPeriod.period,
    filter: filter as Filter,
    view: view as View,
  };
  if (sort !== undefined) {
    if (sort !== null && !(SORTS as readonly unknown[]).includes(sort)) return { error: "Unknown sort." };
    out.sort = sort as Sort | null;
  }
  if (limit !== undefined) {
    if (limit !== null && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > LIMIT_MAX)) {
      return { error: `The limit must be a whole number from 1 to ${LIMIT_MAX}.` };
    }
    out.limit = limit as number | null;
  }
  return { chips: out };
}
