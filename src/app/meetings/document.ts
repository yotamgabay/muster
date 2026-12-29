/**
 * The meeting summary as one document: Markdown for pasting and saving, and HTML for pasting into chat and mail.
 * Both come from the same Doc. Pure: nothing here reads the database, so the transcript never gets in.
 */
import { formatDay } from "@/lib/dates";
import type { PointKind } from "@/lib/types";
import { copied, dirOf, lead } from "./shared";

export type Lang = "en" | "he";
type Labels = Record<PointKind, string> & {
  summary: string;
  followUps: string;
  people: string;
  done: string;
  unchecked: string;
  /** Action items that are nobody's, and those of other people: headings on the meeting page. */
  unassigned: string;
  others: string;
};

export const LABELS: Record<Lang, Labels> = {
  en: {
    summary: "Summary",
    decision: "Decisions",
    todo: "Action items",
    followUps: "Follow-ups",
    change: "What to change",
    question: "Open questions",
    people: "People",
    done: "done",
    unchecked: "not checked",
    unassigned: "Unassigned",
    others: "Others",
  },
  he: {
    summary: "סיכום",
    decision: "החלטות",
    todo: "משימות",
    followUps: "המשך טיפול",
    change: "מה לשנות",
    question: "שאלות פתוחות",
    people: "משתתפים",
    done: "בוצע",
    unchecked: "לא נבדק",
    unassigned: "לא משויך",
    others: "אחרים",
  },
};

export interface Item {
  kind: PointKind;
  text: string;
  who: string;
  /** YYYY-MM-DD, or "" when no date is known. */
  day: string;
  done: boolean;
}
export interface Doc {
  lang: Lang;
  title: string;
  /** YYYY-MM-DD. */
  day: string;
  people: string[];
  summary: string;
  items: Item[];
  /** A 1:1 says what was agreed and what to follow up, so its labels differ. */
  oneOnOne?: boolean;
}

const SUFFIX = ", not checked";
/** Between two people, and between the owner, date and done of one item. A comma can be in a name, so neither uses one. */
export const BETWEEN = " · ";

/** A 1:1's labels: what was decided is "Agreed", and the open list is "To follow up". Other kinds keep LABELS. */
export function labelsFor(lang: Lang, oneOnOne: boolean): Labels {
  const L = LABELS[lang];
  if (!oneOnOne) return L;
  return lang === "he"
    ? { ...L, decision: "סוכם", question: "למעקב" }
    : { ...L, decision: "Agreed", question: "To follow up" };
}

export const localeOf = (lang: Lang) => (lang === "he" ? "he-IL" : "en-GB");

/** "Monday 5 January 2026", in the meeting's language. */
export function longDay(day: string, lang: Lang): string {
  return formatDay(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" }, localeOf(lang));
}

/** A name from the page: a suggested one ends ", not checked", which is said in the document's language. */
export function named(name: string, L: Labels): string {
  return name.endsWith(SUFFIX) ? `${name.slice(0, -SUFFIX.length)}, ${L.unchecked}` : name;
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");

/** Owner, date and done, as far as each is known. */
function partsOf(it: Item, lang: Lang): string[] {
  const L = LABELS[lang];
  const parts: string[] = [];
  if (it.who) parts.push(named(it.who, L));
  if (it.day) {
    // A date after a name that reads the other way would be drawn away from its month, so a direction mark goes before it.
    const dir = lang === "he" ? "rtl" : "ltr";
    const mark = it.who && dirOf(it.who) !== dir ? (dir === "rtl" ? "\u200f" : "\u200e") : "";
    parts.push(mark + formatDay(it.day, undefined, localeOf(lang)));
  }
  if (it.done) parts.push(L.done);
  return parts;
}

function itemLine(it: Item, lang: Lang): string {
  const parts = partsOf(it, lang);
  const text = lead(oneLine(copied(it.text)), dirOf(it.text));
  // A Hebrew line takes the same mark before its brackets as on screen, so the owner and date stay after the text.
  const mark = parts.length && dirOf(it.text) === "rtl" ? "\u200f" : "";
  return `- ${text}${parts.length ? `${mark} (${parts.join(BETWEEN)})` : ""}`;
}

/** A "<" would start an HTML tag in a viewer. Inside `code` it already shows as typed, and a backslash would show too. */
const literal = (md: string) =>
  md.replace(/(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)|(\\*)</g, (m, ticks, slashes) =>
    ticks ? m : `${slashes}${slashes}\\<`,
  );

export function toMarkdown(doc: Doc): string {
  const L = labelsFor(doc.lang, !!doc.oneOnOne);
  const list = (kind: PointKind) =>
    doc.items
      .filter((it) => it.kind === kind)
      .map((it) => itemLine(it, doc.lang))
      .join("\n");
  const section = (title: string, body: string) => (body ? `## ${title}\n${body}` : "");

  const summary = doc.summary.trim();
  // Each line of the summary finds its own direction, while on screen the whole summary has one.
  // Each line is its own paragraph: a single line break would be joined into one paragraph in Markdown.
  const summaryBody = copied(summary)
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => lead(l, dirOf(summary)))
    .join("\n\n");
  const followUps = (["change", "question"] as const)
    .map((kind) => ({ title: L[kind], body: list(kind) }))
    .filter((s) => s.body)
    .map((s) => `### ${s.title}\n${s.body}`);

  const date = doc.day ? longDay(doc.day, doc.lang) : "";
  const people = doc.people.length ? `${L.people}: ${doc.people.map((n) => named(n, L)).join(BETWEEN)}` : "";
  return literal(
    [
      `# ${oneLine(doc.title)}`,
      date,
      people,
      summary ? section(L.summary, summaryBody) : "",
      section(L.decision, list("decision")),
      section(L.todo, list("todo")),
      followUps.length ? [`## ${L.followUps}`, ...followUps].join("\n\n") : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function toHtml(doc: Doc): string {
  const L = labelsFor(doc.lang, !!doc.oneOnOne);
  const itemHtml = (it: Item) => {
    const parts = partsOf(it, doc.lang);
    const text = oneLine(copied(it.text));
    return `<li dir="${dirOf(it.text)}">${esc(text)}${parts.length ? ` <span>(${esc(parts.join(BETWEEN))})</span>` : ""}</li>`;
  };
  const list = (kind: PointKind) => {
    const rows = doc.items.filter((it) => it.kind === kind);
    return rows.length ? `<ul>${rows.map(itemHtml).join("")}</ul>` : "";
  };
  const section = (title: string, body: string) => (body ? `<h2>${esc(title)}</h2>${body}` : "");

  const summary = doc.summary.trim();
  const summaryBody = summary
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => `<p dir="${dirOf(l)}">${esc(copied(l))}</p>`)
    .join("");
  const change = list("change");
  const question = list("question");
  const followUps = [
    change && `<h3>${esc(L.change)}</h3>${change}`,
    question && `<h3>${esc(L.question)}</h3>${question}`,
  ].filter(Boolean);

  const date = doc.day ? longDay(doc.day, doc.lang) : "";
  const people = doc.people.length ? `${L.people}: ${doc.people.map((n) => named(n, L)).join(BETWEEN)}` : "";
  const body = [
    `<h1>${esc(oneLine(doc.title))}</h1>`,
    date && `<p>${esc(date)}</p>`,
    people && `<p>${esc(people)}</p>`,
    summary && section(L.summary, summaryBody),
    section(L.decision, list("decision")),
    section(L.todo, list("todo")),
    followUps.length ? `<h2>${esc(L.followUps)}</h2>${followUps.join("")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return `<div dir="${doc.lang === "he" ? "rtl" : "ltr"}">\n${body}\n</div>`;
}

/** "2026-01-05 Retro notes.md": characters a file system refuses become spaces, and the name stays under 80. */
export function fileName(title: string, day: string): string {
  const base = `${day} ${title}`.replace(/[\\/:*?"<>|\p{Cc}]/gu, " ").replace(/ +/g, " ");
  const cut = [...base].slice(0, 80).join("").trim();
  return `${cut || "Meeting"}.md`;
}
