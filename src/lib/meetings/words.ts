/**
 * Team words: a word the transcript gets wrong, and the right spelling. Pure, so the server and the browser share it.
 */

export type TeamWord = { id: number; heard: string; word: string };
export type Pair = { heard: string; word: string };
export type Token = { text: string; word: boolean; marked: boolean };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A whole word: not glued to letters, digits or a Hebrew prefix, and not part of a longer term such as "my-jira" or "jira.io".
const BEFORE = `(?<![\\p{L}\\p{M}\\p{N}_])(?<!\\p{L}['’׳״"])(?<![A-Za-z0-9][.-])`;
const AFTER = `(?![\\p{L}\\p{M}\\p{N}_])(?!['’](?!s(?!\\p{L}))\\p{L})(?![׳״"]\\p{L})(?![.-][A-Za-z0-9])`;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

/** Whole-word matches of these spellings, longest first. A space in a spelling matches any run of spaces, and a hyphen may carry the word joiner that shown() adds. Null when there are none. */
function phraseRe(spellings: string[]): RegExp | null {
  const alts = [...new Set(spellings.map((s) => norm(s.trim())).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map((h) => h.split(" ").map(escapeRe).join("\\s+").replace(/-/g, "-\\u2060?"));
  return alts.length ? new RegExp(`${BEFORE}(?:${alts.join("|")})${AFTER}`, "giu") : null;
}

/** One pass over the text, longest `heard` first, so a correction is never corrected again. */
export function replaceWords(text: string, pairs: Pair[]): string {
  const map = new Map<string, string>();
  for (const p of pairs) {
    const heard = p.heard.trim();
    if (heard && !map.has(norm(heard))) map.set(norm(heard), p.word);
  }
  const re = phraseRe([...map.keys()]);
  if (!re) return text;
  return text.replace(re, (m) => map.get(norm(m)) ?? m);
}

const LATIN = "[A-Za-z0-9_]+(?:(?:[.'’]|-\\u2060?)[A-Za-z0-9_]+)*";
const HEBREW = "[א-ת]+(?:['׳\"״][א-ת]+)*['׳]?";
const TOKEN = new RegExp(`${LATIN}|${HEBREW}`, "gu");

/** Marks what a lead may want to fix: English in Hebrew text, acronyms, product names, and anything not already known. */
function marked(clean: string, rtl: boolean, known: Set<string>): boolean {
  if (known.has(clean.toLowerCase())) return false;
  if (/^[A-Z][A-Z0-9_]+-\d+$/.test(clean)) return false; // ticket keys
  if (/^(e\.g|i\.e)$/i.test(clean)) return false;
  const latin = /[A-Za-z]/.test(clean);
  if (rtl) return latin;
  if (/^[A-Z]{2,10}s?$/.test(clean)) return true; // CI, APIs
  if (/^[A-Za-z]+$/.test(clean) && /[A-Z]/.test(clean.slice(1))) return true; // GitHub
  if (latin && /\d/.test(clean)) return true; // k8s
  if (/[A-Za-z0-9][_.][A-Za-z0-9]/.test(clean)) return true; // node.js, snake_case
  return /[א-ת][״"][א-ת]/.test(clean); // Hebrew acronym
}

/** Splits shown text into words and the rest. Joined, the tokens give the text back exactly. */
export function tokens(shown: string, rtl: boolean, known: string[]): Token[] {
  const names = new Set(known.map((k) => k.trim().toLowerCase()).filter(Boolean));
  // Where a known spelling of several words or with a mark inside ("pull request", "CI/CD") is in the text: its words are not marked.
  const re = phraseRe(known);
  const spans: [number, number][] = re
    ? [...shown.matchAll(re)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length])
    : [];
  const out: Token[] = [];
  let at = 0;
  for (const m of shown.matchAll(TOKEN)) {
    const i = m.index ?? 0;
    if (i > at) out.push({ text: shown.slice(at, i), word: false, marked: false });
    const text = m[0];
    const clean = text.replace(/\u2060/g, "");
    const word = !/^\d+$/.test(clean);
    const inside = spans.some(([from, to]) => i >= from && i + text.length <= to);
    out.push({ text, word, marked: word && !inside && marked(clean, rtl, names) });
    at = i + text.length;
  }
  if (at < shown.length) out.push({ text: shown.slice(at), word: false, marked: false });
  return out;
}

/** The spellings the summary model is asked to use. Newest first, whole entries only, at most 1500 characters. */
export function withTerms(prompt: string, terms: string[]): string {
  const seen = new Set<string>();
  const list: string[] = [];
  let len = 0;
  for (const t of terms) {
    const w = t.trim();
    if (!w || seen.has(w.toLowerCase())) continue;
    seen.add(w.toLowerCase());
    const next = list.length ? len + 2 + w.length : w.length;
    if (next > 1500) break;
    list.push(w);
    len = next;
  }
  if (!list.length) return prompt;
  return `${prompt}\nCorrect spellings of the team's words: ${list.join(", ")}. Use these spellings.`;
}
