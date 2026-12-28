/**
 * Plain rules for the easy sentences in the Ask Shlomi panel. No model: a sentence either matches a rule, or it is
 * "unknown". Nothing here changes data. Verbs such as "delete", "mark" or "set" never perform anything.
 */
import type { Chips, Period, Sort } from "./ask-panel";
import { periodPhrase } from "./ask-period";
import { today as todayDay } from "./dates";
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

/** The first word of a name, as the panel matches first names. */
const firstOf = (name: string): string => words(name).split(" ")[0] ?? "";

/** Does the phrase appear as whole words in the padded text? Works for Hebrew, where \b does not. */
const hasWords = (padded: string, phrase: string): boolean => {
  const w = words(phrase);
  return w !== "" && padded.includes(` ${w} `);
};

/**
 * The people a sentence names: a full name, or a first name that only one active member has. A first name shared by
 * two or more active members is returned as ambiguous, to be chosen between. A first name that belongs to someone
 * named in full is not ambiguous: "Dana Cohen" names Dana Cohen only.
 */
export function namedPeople(text: string, members: Person[]): { named: Person[]; ambiguous: Person[] } {
  const padded = ` ${words(text)} `;
  const firstCount = new Map<string, number>();
  for (const m of members) {
    const first = firstOf(m.name);
    firstCount.set(first, (firstCount.get(first) ?? 0) + 1);
  }
  const named: Person[] = [];
  const ambiguous: Person[] = [];
  for (const m of members) {
    if (hasWords(padded, m.name)) {
      named.push(m);
      continue;
    }
    const first = firstOf(m.name);
    if (first === "" || !hasWords(padded, first)) continue;
    if (firstCount.get(first) === 1) named.push(m);
    else ambiguous.push(m);
  }
  const namedFirsts = new Set(named.map((m) => firstOf(m.name)));
  return { named, ambiguous: ambiguous.filter((m) => !namedFirsts.has(firstOf(m.name))) };
}

const PLAIN =
  "what did do does is are was were has have been working worked work on doing the a in for of and with this s show me מה עשה עשתה עשו היום";
/** Plain words that add no subject, filter or period, in the name rule. */
const PLAIN_WORDS = new Set(PLAIN.split(" "));
/** Words that only make sense around a sort: "the longest one", "most", "of", "the hebrew of". */
const SORT_PLAIN = new Set(["one", "most", "top", "ביותר", "הכי", "של", "את", "כל"]);
/** The `blocked` rule also allows its own words and the plain words of a team question. */
const BLOCKED_WORDS = new Set([
  ...PLAIN_WORDS,
  "blocked",
  "open",
  "ticket",
  "tickets",
  "which",
  "team",
  "our",
  "who",
  "anything",
]);

const PERIOD_PHRASES = /\btoday\b|\blast\s+(5|10)\s+(working\s+)?days\b|\blast\s+(30|90)\s+days\b|\bsprint\b/g;

/**
 * Does every word of the sentence belong to a named person, a period phrase, or the allowed words? If not, the rule
 * would be answering a different question, so the sentence is left "unknown" for the model.
 */
const wholeSentence = (t: string, people: Person[], allowed: Set<string>): boolean => {
  const names = new Set(people.flatMap((m) => words(m.name).split(" ")));
  return words(t.replace(PERIOD_PHRASES, " "))
    .split(" ")
    .filter((w) => w !== "" && !names.has(w))
    .every((w) => allowed.has(w));
};

/** The sort a sentence asks for, in English or Hebrew. "Oldest" is the earliest start; "most recent" the latest day. */
const SORT_RULES: { sort: Sort; re: RegExp }[] = [
  {
    sort: "longest",
    re: /\b(?:longest|slowest)\b|(?<!\p{L})(?:הכי\s+)?ה?(?:ארו(?:ך|כה|כות|כים)|איטי(?:ת|ם)?)(?!\p{L})/u,
  },
  { sort: "oldest", re: /\boldest\b|(?<!\p{L})(?:הכי\s+)?ה?(?:ישנה|ישן|ותיקה|ותיק)(?!\p{L})/u },
  {
    sort: "recent",
    re: /\bmost\s+recent\b|\blatest\b|\bnewest\b|(?<!\p{L})(?:הכי\s+)?ה?(?:אחרונה|חדשה|חדש)(?!\p{L})/u,
  },
];
const sortOf = (text: string): { sort: Sort; match: string; index: number } | null => {
  for (const rule of SORT_RULES) {
    const m = rule.re.exec(text);
    if (m) return { sort: rule.sort, match: m[0], index: m.index };
  }
  return null;
};
/** A number that counts the sorted rows: "top 5", "5 longest". */
const COUNT = /\btop\s+(\d{1,3})\b|\b(\d{1,3})\s+(?=(?:longest|slowest|oldest|most\s+recent|latest|newest)\b)/;
const SUBJECT =
  /\b(?:tasks|tickets|pull\s+requests|task|ticket|pull\s+request|work)\b|(?<!\p{L})ה?(?:משימות|משימה)(?!\p{L})/gu;
/** The subject a sort names, from its first subject word: tickets, pull requests, or work (tasks and משימה). */
const subjectOf = (s: string): Chips["what"] | undefined => {
  const hit = s.match(SUBJECT)?.[0];
  if (hit === undefined) return undefined;
  if (/ticket/.test(hit)) return "tickets";
  if (/pull/.test(hit)) return "pulls";
  return "work";
};
/** Words that say one item, not many: "the longest task" is one, "the longest tasks" is all. */
const SINGULAR =
  /\b(?:one|task|ticket|pull\s+request)\b|(?<!\p{L})ה?(?:משימה|ארוכה|איטית|ישנה|ותיקה|אחרונה|חדשה)(?!\p{L})/u;
const TEAM = /\b(?:team|someone|anyone|everyone|everybody)\b|(?<!\p{L})ה?(?:צוות|מישהו|כולם)(?!\p{L})/u;
/** Every team word in the text, removed. */
const withoutTeam = (s: string): string => s.replace(new RegExp(TEAM.source, "gu"), " ");
/** Ranking people is refused: "who", "rank", and the Hebrew for who. */
const RANKING = /\b(?:who|rank|ranking)\b|(?<!\p{L})מי(?!\p{L})/u;
const CHANGE = /\b(delete|remove|mark|set|change|update|edit|move|rename|create|add|close|sync)\b/;

const normalize = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[?.!]+$/, "")
    .trim();

/** Removes the first match of a pattern from the text, leaving a space where it was. */
const cut = (text: string, m: { index: number; match?: string; 0?: string }): string => {
  const hit = m.match ?? m[0] ?? "";
  return `${text.slice(0, m.index)} ${text.slice(m.index + hit.length)}`;
};

/**
 * Works out what a sentence means. `items` are the palette items: pages, people, meetings and tickets. `today` is the
 * day the periods count back from (the clock by default).
 */
export function understand(
  text: string,
  { members, items, today = todayDay() }: { members: Person[]; items: Item[]; today?: string },
): Understood {
  const t = normalize(text);
  if (t === "") return { kind: "unknown" };

  // Start a recording: the form opens, and nothing records until Record is pressed.
  if (RECORD.test(t)) return { kind: "record" };

  const { named, ambiguous } = namedPeople(t, members);
  const pagesAndPeople = items.filter((i) => i.id.startsWith("page:") || i.id.startsWith("person:"));
  // A first name shared by two people: the panel offers those two to choose between.
  const chooseAmbiguous = (): Understood => {
    const people = new Set(ambiguous.map((m) => m.id));
    return {
      kind: "choose",
      items: pagesAndPeople.filter((i) => i.id.startsWith("person:") && people.has(Number(i.id.slice(7)))),
    };
  };

  if (/\bblocked\b/.test(t)) {
    if (!wholeSentence(t, [...named, ...ambiguous], BLOCKED_WORDS)) return { kind: "unknown" };
    if (ambiguous.length > 0) return chooseAmbiguous();
    return {
      kind: "ask",
      chips: {
        what: "tickets",
        filter: "blocked",
        period: "today",
        view: "list",
        who: named.length > 0 ? named.map((m) => m.id) : "team",
      },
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
  const target = t.match(/^(open|go to|show)\s+(.+)$/)?.[2] ?? null;
  const pageOrPerson = target !== null ? filterItems(pagesAndPeople, target) : [];
  if (pageOrPerson.length === 1 && pageOrPerson[0]) return { kind: "go", item: pageOrPerson[0] };
  if (pageOrPerson.length > 1) return { kind: "choose", items: pageOrPerson };
  if (target === null) {
    const whole = pagesAndPeople.filter((i) => (i.name ?? i.label).toLowerCase() === t);
    if (whole.length === 1 && whole[0]) return { kind: "go", item: whole[0] };
    if (whole.length > 1) return { kind: "choose", items: whole };
  }

  // Ranking people, in any words, is refused: the sentence is left unknown.
  if (RANKING.test(t) && sortOf(t) !== null) return { kind: "unknown" };

  return askRule(t, named, ambiguous, today, chooseAmbiguous) ?? { kind: "unknown" };
}

/**
 * The question rule: a period, a sort, or the names or team of a sentence. Its words must all be people, periods,
 * sorts, counts, team words or plain words, else the sentence is unknown (the rule returns { kind: "unknown" }).
 * Returns null when the sentence asks for none of these. A sentence with names or the team sets who, the subject
 * and filter; a sort or a period alone changes only what it says.
 */
function askRule(
  t: string,
  named: Person[],
  ambiguous: Person[],
  today: string,
  chooseAmbiguous: () => Understood,
): Understood | null {
  const people = [...named, ...ambiguous];
  let rest = t;
  let period: Period | undefined;
  const phrase = periodPhrase(rest, today);
  if (phrase) {
    period = phrase.period;
    rest = phrase.rest;
  }
  const count = COUNT.exec(rest);
  if (count) rest = cut(rest, count);
  const sort = sortOf(rest);
  if (sort) rest = cut(rest, sort);
  if (!sort && count) return { kind: "unknown" };

  // With a sort, the subject says one or many, and the team words say who. Without one, they stay as leftovers.
  let limit: number | undefined;
  let subject: Chips["what"] | undefined;
  if (sort) {
    const singular = SINGULAR.test(`${rest} ${sort.match}`);
    subject = subjectOf(rest);
    const subjects = rest.replace(SUBJECT, " ");
    rest = subjects.replace(/\bone\b/g, " ");
    if (count) limit = Number(count[1] ?? count[2]);
    else if (singular) limit = 1;
  }
  const team = TEAM.test(rest);
  rest = withoutTeam(rest);

  if (people.length === 0 && !team && !sort && period === undefined) return null;

  // Every other word must be a plain one, or a name the sentence gives.
  const nameWords = new Set(people.flatMap((m) => words(m.name).split(" ")));
  const extra = words(rest)
    .split(" ")
    .filter((w) => w !== "" && !nameWords.has(w) && !PLAIN_WORDS.has(w) && !SORT_PLAIN.has(w));
  if (extra.length > 0) return { kind: "unknown" };

  if (ambiguous.length > 0) return chooseAmbiguous();
  const chips: Partial<Chips> = {};
  if (period !== undefined) chips.period = period;
  if (named.length > 0 || team) {
    chips.who = named.length > 0 ? named.map((m) => m.id) : "team";
    chips.what = subject ?? "work";
    chips.filter = "all";
    chips.view = named.length >= 2 && !sort ? "sideBySide" : "list";
    chips.sort = sort?.sort ?? null;
    chips.limit = limit ?? null;
  } else if (sort) {
    // A sort alone changes the sort and the limit (null when there is none); its subject, if it names one, too.
    chips.sort = sort.sort;
    chips.limit = limit ?? null;
    if (subject !== undefined) chips.what = subject;
  }
  return { kind: "ask", chips };
}

/** A period as the words a sentence would use for it, so a suggestion can say it. */
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayShort = (day: string): string => `${Number(day.slice(8, 10))} ${MONTH_SHORT[Number(day.slice(5, 7)) - 1]}`;
const PRESET_WORDS: Record<string, string> = {
  today: "today",
  d5: "in the last 5 working days",
  d10: "in the last 10 working days",
  d30: "in the last 30 days",
  d90: "in the last 90 days",
  sprint: "in the sprint",
};
function periodWords(period: Period): string {
  if (typeof period === "string") return PRESET_WORDS[period] ?? "";
  if (period.from === period.to) return `on ${dayShort(period.from)}`;
  return period.to === null
    ? `since ${dayShort(period.from)}`
    : `from ${dayShort(period.from)} to ${dayShort(period.to)}`;
}

/**
 * What a sentence could not be understood for: the part that was not understood, and one question that works, built
 * from the name, period and sort the sentence did give. Ranking people is answered with the longest task.
 */
export function notUnderstood(
  text: string,
  members: Person[],
  items: Item[],
  today = todayDay(),
): { part: string; suggestion: string } {
  const DEFAULT = "what is the longest task";
  const t = normalize(text);
  const sort = sortOf(t);
  const ranking = RANKING.exec(t);
  if (ranking && sort) return { part: ranking[0], suggestion: "the longest task" };
  const change = CHANGE.exec(t);
  if (change) return { part: change[1] ?? "", suggestion: DEFAULT };

  // The words no rule takes: what is left once the period, the names, the counts, the sort and the subject are gone.
  const phrase = periodPhrase(t, today);
  let rest = phrase ? phrase.rest : t;
  const count = COUNT.exec(rest);
  if (count) rest = cut(rest, count);
  const sortHit = sortOf(rest);
  if (sortHit) rest = cut(rest, sortHit);
  rest = withoutTeam(rest.replace(SUBJECT, " "));
  const { named, ambiguous } = namedPeople(t, members);
  const nameWords = new Set([...named, ...ambiguous].flatMap((m) => words(m.name).split(" ")));
  const part = words(rest)
    .split(" ")
    .filter((w) => w !== "" && !nameWords.has(w) && !PLAIN_WORDS.has(w) && !SORT_PLAIN.has(w))
    .join(" ");

  // The closest question that the rules understand, built from the person (if one is named), the sort and the period.
  const period = phrase ? ` ${periodWords(phrase.period)}` : "";
  const onePerson = named.length === 1 && named[0] ? named[0].name : null;
  const sortWord = sort ? (sort.sort === "recent" ? "most recent" : sort.sort === "oldest" ? "oldest" : "longest") : "";
  const candidates = sort
    ? [`what is ${onePerson ? `${onePerson}'s` : "the"} ${sortWord} task${period}`]
    : [`what did ${onePerson ?? "the team"} do${period}`];
  const suggestion =
    [...candidates, DEFAULT].find((c) => understand(c, { members, items, today }).kind === "ask") ?? DEFAULT;
  return { part: part || t, suggestion };
}
