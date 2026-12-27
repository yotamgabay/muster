/**
 * Plain rules for the easy sentences in the Ask Shlomi panel. No model: a sentence either matches a rule, or it is
 * "unknown". Nothing here changes data. Verbs such as "delete", "mark" or "set" never perform anything.
 */
import type { Chips, Period } from "./ask-panel";
import { filterItems, type Item } from "./palette";

export type Understood =
  | { kind: "go"; item: Item }
  | { kind: "choose"; items: Item[] }
  | { kind: "record" }
  | { kind: "ask"; chips: Partial<Chips> }
  | { kind: "unknown" };

export interface Person {
  id: number;
  name: string;
}

const TICKET_KEY = /^[a-z][a-z0-9]*-\d+$/;
const RECORD = /^(record|(start|begin|new)(\s+(a|an|new))*\s+(recording|meeting))$/;

/** Words of a name, with punctuation as spaces, so that "Ana's" still counts as "ana". Letters of any script. */
const words = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Does the phrase appear as whole words in the padded text? Works for Hebrew, where \b does not. */
const hasWords = (padded: string, phrase: string): boolean => {
  const w = words(phrase);
  return w !== "" && padded.includes(` ${w} `);
};

/**
 * The people a sentence names: a full name, or a first name that only one active member has. A first name shared by
 * two or more active members is returned as ambiguous, to be chosen between.
 */
export function namedPeople(text: string, members: Person[]): { named: Person[]; ambiguous: Person[] } {
  const padded = ` ${words(text)} `;
  const firstCount = new Map<string, number>();
  for (const m of members) {
    const first = words(m.name).split(" ")[0] ?? "";
    firstCount.set(first, (firstCount.get(first) ?? 0) + 1);
  }
  const named: Person[] = [];
  const ambiguous: Person[] = [];
  for (const m of members) {
    if (hasWords(padded, m.name)) {
      named.push(m);
      continue;
    }
    const first = words(m.name).split(" ")[0] ?? "";
    if (first === "" || !hasWords(padded, first)) continue;
    if (firstCount.get(first) === 1) named.push(m);
    else ambiguous.push(m);
  }
  return { named, ambiguous };
}

/** The period a sentence asks for, if it says one. */
export function periodIn(text: string): Period | undefined {
  if (/\btoday\b/.test(text)) return "today";
  if (/\blast\s+5\s+(working\s+)?days\b/.test(text)) return "d5";
  if (/\blast\s+10\s+(working\s+)?days\b/.test(text)) return "d10";
  if (/\blast\s+30\s+days\b/.test(text)) return "d30";
  if (/\blast\s+90\s+days\b/.test(text)) return "d90";
  if (/\bsprint\b/.test(text)) return "sprint";
  return undefined;
}

/** Works out what a sentence means. `items` are the palette items: pages, people, meetings and tickets. */
export function understand(text: string, { members, items }: { members: Person[]; items: Item[] }): Understood {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/[?.!]+$/, "")
    .trim();
  if (t === "") return { kind: "unknown" };

  // Start a recording: the form opens, and nothing records until Record is pressed.
  if (RECORD.test(t)) return { kind: "record" };

  const { named, ambiguous } = namedPeople(t, members);
  const teamOrNamed = (): Chips["who"] => (named.length > 0 ? named.map((m) => m.id) : "team");

  if (/\bblocked\b/.test(t)) {
    return {
      kind: "ask",
      chips: { what: "tickets", filter: "blocked", period: "today", view: "list", who: teamOrNamed() },
    };
  }

  const tickets = items.filter((i) => i.ticket !== undefined);
  const findMatch = t.match(/^find\s+(.+)$/)?.[1] ?? (TICKET_KEY.test(t) ? t : null);
  if (findMatch !== null) {
    const found = filterItems(tickets, findMatch.trim());
    if (found.length === 1 && found[0]) return { kind: "go", item: found[0] };
    if (found.length > 1) return { kind: "choose", items: found };
    return { kind: "unknown" };
  }

  // Pages and people: "open X", "go to X", "show X", or the whole text is a page or person name.
  const pagesAndPeople = items.filter((i) => i.id.startsWith("page:") || i.id.startsWith("person:"));
  const target = t.match(/^(open|go to|show)\s+(.+)$/)?.[2] ?? null;
  const pageOrPerson = target !== null ? filterItems(pagesAndPeople, target) : [];
  if (pageOrPerson.length === 1 && pageOrPerson[0]) return { kind: "go", item: pageOrPerson[0] };
  if (pageOrPerson.length > 1) return { kind: "choose", items: pageOrPerson };
  if (target === null) {
    const whole = pagesAndPeople.filter((i) => i.label.toLowerCase() === t);
    if (whole.length === 1 && whole[0]) return { kind: "go", item: whole[0] };
    if (whole.length > 1) return { kind: "choose", items: whole };
  }

  // Someone's work. Two or more names compare side by side.
  if (named.length > 0 || ambiguous.length > 0) {
    if (named.length === 0) {
      const people = new Set(ambiguous.map((m) => m.id));
      return {
        kind: "choose",
        items: pagesAndPeople.filter((i) => i.id.startsWith("person:") && people.has(Number(i.id.slice(7)))),
      };
    }
    const period = periodIn(t);
    const chips: Partial<Chips> = { who: named.map((m) => m.id), what: "work" };
    if (period !== undefined) chips.period = period;
    if (named.length >= 2) chips.view = "sideBySide";
    return { kind: "ask", chips };
  }

  return { kind: "unknown" };
}
