/**
 * Decides whether a passage of talk is worth keeping. Pure: the listener and the tests share it.
 * A passage is kept only when it names something the team works with AND says why or what was decided. Anything
 * about a person's pay, health, leave, performance or dismissal is never kept.
 */

import type { TeamWord } from "../meetings/words";

export type Term = { match: string; topic: string };
export type Judged = { topic: string };

/** Phrases that show a decision or a reason. Matched as plain text, lower-cased. */
const DECISIONS = [
  "we decided",
  "decided to",
  "because",
  "the reason",
  "agreed to",
  "החלטנו",
  "הסיבה",
  "בגלל ש",
  "סיכמנו",
];

/** Hebrew "because" (כי) as a word of its own, so that "הכי" (most) is not one. Only ו or ש may be glued in front. */
const BECAUSE_HE = /(?<![\p{L}\p{N}_])[וש]?כי(?![\p{L}\p{N}_])/u;

const SENSITIVE = [
  "salary",
  "salaries",
  "salaried",
  "sick",
  "sickness",
  "sicknesses",
  "sickday",
  "sickdays",
  "sickleave",
  "health",
  "vacation",
  "vacations",
  "vacationed",
  "vacationing",
  "performance",
  "performances",
  "fired",
  "fire",
  "fires",
  "firing",
  "firings",
  "dismiss",
  "dismisses",
  "dismissed",
  "dismissing",
  "dismissal",
  "dismissals",
  "משכורת",
  "משכורות",
  "משכורתו",
  "משכורתה",
  "משכורתם",
  "שכר",
  "שכרו",
  "שכרה",
  "שכרם",
  "מחלה",
  "מחלות",
  "מחלת",
  "מחלתו",
  "מחלתה",
  "בריאות",
  "בריאותי",
  "בריאותית",
  "בריאותו",
  "בריאותה",
  "בריאותם",
  "משכורתי",
  "מחלתם",
  "חופשתם",
  "פיטורו",
  "פיטורה",
  "פיטוריהם",
  "פוטרתי",
  "פוטרנו",
  "יפוטר",
  "תפוטר",
  "חופשה",
  "חופשות",
  "חופשת",
  "חופשתי",
  "חופשתו",
  "חופשתה",
  "ביצועים",
  "ביצועי",
  "ביצועיו",
  "ביצועיה",
  "ביצועיהם",
  "פיטורים",
  "פיטורין",
  "פיטורי",
  "פיטוריו",
  "פיטוריה",
  "פיטר",
  "פיטרה",
  "פיטרו",
  "פיטרנו",
  "פיטרתי",
  "לפטר",
  "מפטר",
  "מפטרת",
  "מפטרים",
  "יפטר",
  "יפטרו",
  "פוטר",
  "פוטרה",
  "פוטרו",
  "מפוטרת",
  "מפוטרים",
  "מפוטרות",
  "יפוטרו",
  "תפטר",
  "שכרי",
];

const TICKET = /(?<![A-Za-z0-9])[A-Z]+-\d+(?![A-Za-z0-9])/g;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A whole word, not glued to letters or digits; a Hebrew prefix (ה ב ל מ ו ש כ) may come before it. */
export const whole = (s: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])[הבלמושכ]{0,3}${escapeRe(s)}(?![\\p{L}\\p{N}_])`, "iu");
const SENSITIVE_RES = SENSITIVE.map(whole);

/** Terms from the team's words (what is heard -> the right word), Jira project keys and GitHub repo names. */
export function termsFrom(teamWords: TeamWord[], jiraProjects: string[], githubRepos: string[]): Term[] {
  const out: Term[] = [];
  for (const w of teamWords) {
    if (w.heard.trim()) out.push({ match: w.heard.trim(), topic: w.word });
    if (w.word.trim()) out.push({ match: w.word.trim(), topic: w.word });
  }
  for (const p of jiraProjects) if (p.trim()) out.push({ match: p.trim(), topic: p.trim() });
  for (const r of githubRepos) {
    const name = r.split("/").pop()?.trim() ?? "";
    if (name) out.push({ match: name, topic: name });
  }
  return out;
}

/**
 * The topic a passage is kept under, or null. Kept only when a term AND a decision or reason both occur. A ticket
 * key (ABC-12) is a term of its own. Sensitive passages are never kept, whatever else they say.
 */
export function judge(text: string, terms: Term[]): Judged | null {
  if (SENSITIVE_RES.some((re) => re.test(text))) return null;
  const lower = text.toLowerCase();
  if (!BECAUSE_HE.test(text) && !DECISIONS.some((p) => lower.includes(p))) return null;
  const hit = terms.find((t) => t.match && whole(t.match).test(text));
  if (hit) return { topic: hit.topic };
  const key = text.match(TICKET)?.[0];
  return key ? { topic: key } : null;
}
