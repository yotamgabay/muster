/** Jira task drafts: pure helpers, safe on the client. No I/O. */

export type Draft = {
  pointId: number;
  title: string;
  /** The Jira description, as plain text. */
  body: string;
  project: string;
  /** Issue type name. */
  type: string;
  /** Jira account id, or "". */
  assignee: string;
  /** "YYYY-MM-DD" or "". */
  due: string;
};
export type DraftCard = Draft & {
  /** Key of an open ticket that looks like the same work, or "". */
  duplicate: string;
  /** True when an earlier send got no answer from Jira. */
  pending: boolean;
};
export type DraftAnswer = {
  ok: boolean;
  message: string;
  /** What has to be connected in Settings first. */
  needs?: "jira" | "model";
  drafts: DraftCard[];
  projects: { key: string; name: string; types: string[] }[];
  people: { id: string; name: string }[];
  /** Permission or read problems, shown once above the drafts. */
  problem: string;
  tickets: Record<string, { url: string; summary: string }>;
};
export type CreateResult = { pointId: number; ok: boolean; message: string; key?: string; url?: string };
export type CreateAnswer = { ok: boolean; message: string; results: CreateResult[] };

export type TaskFields = { title: string; details: string; meeting: string; date: string; owner: string };

/** A bracket or parenthesis pair, with no nested pair inside. */
const PAIR = /\[[^[\]]*\]|\([^()]*\)/g;

/** Template placeholders are filled from `values`. Unknown placeholders stay as written. Blank values drop out with their separators, and a pair whose only content is blank values goes too. */
export function fill(template: string, values: TaskFields): string {
  const known = new Map(Object.entries(values));
  const blank = (name: string) => known.get(name)?.trim() === "";
  const kept = template.replace(PAIR, (pair) => {
    const names = [...pair.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "");
    const rest = pair.slice(1, -1).replace(/\{\w+\}/g, "");
    return names.length > 0 && names.every(blank) && /^[\s,;|·:–—-]*$/.test(rest) ? `{${names[0]}}` : pair;
  });
  // Blank placeholders leave the template with their dash or colon, before any value is filled in.
  const gaps = [...known.keys()].filter(blank);
  const gone = `\\{(?:${gaps.join("|")})\\}`;
  const S = "[^\\S\\n]*";
  const bare =
    gaps.length > 0
      ? kept
          .replace(new RegExp(`${gone}${S}:${S}`, "g"), "")
          .replace(new RegExp(`${S}[-–—:]${S}${gone}`, "g"), "")
          .replace(new RegExp(`${S}[,;|·]${S}${gone}(?=${S}(?:[\\]),;|·]|$))`, "gm"), "")
          .replace(new RegExp(`(^|[[(])${S}${gone}${S}[-–—,;|·]${S}`, "gm"), "$1")
          .replace(new RegExp(gone, "g"), "")
      : kept;
  const filled = bare
    .split("\n")
    .map((line) => line.replace(/(,\s*){2,}/g, ", ").replace(/^[\s,;|·]+|[\s,;|·]+$/g, ""))
    .join("\n")
    .replace(/\{(\w+)\}/g, (whole, name: string) => known.get(name) ?? whole);
  return filled.replace(/\n{3,}/g, "\n\n").trim();
}

const PREFIXES = "והבלמשכ";

/** Without one Hebrew prefix letter (ו ה ב ל מ ש כ), if the word has one. */
function stem(word: string): string {
  return word.length > 2 && PREFIXES.includes(word.charAt(0)) && /[\u0590-\u05ff]/u.test(word.charAt(1))
    ? word.slice(1)
    : word;
}

/** Same word, allowing one side to carry a Hebrew prefix letter the other lacks. */
function same(a: string, b: string): boolean {
  return a === b || stem(a) === b || a === stem(b) || stem(a) === stem(b);
}

/** Distinct lower-case words of letters and digits. */
function words(text: string): string[] {
  return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
}

/** The key of the open ticket whose summary shares most words with `title`: at least 2 shared words and at least 60% of the larger set. "" when none. */
export function similar(title: string, openIssues: { key: string; summary: string }[]): string {
  const mine = words(title);
  let best = "";
  let bestScore = 0;
  for (const issue of openIssues) {
    const theirs = words(issue.summary);
    const shared = mine.filter((w) => theirs.some((t) => same(w, t))).length;
    const size = Math.max(mine.length, theirs.length);
    if (shared < 2 || size === 0) continue;
    const score = shared / size;
    if (score >= 0.6 && score > bestScore) {
      best = issue.key;
      bestScore = score;
    }
  }
  return best;
}

/** Atlassian Document Format: one paragraph per line; a blank line is an empty paragraph. */
export function toAdf(text: string) {
  return {
    type: "doc",
    version: 1,
    content: text.split(/\r?\n/).map((line) => ({
      type: "paragraph",
      content: line ? [{ type: "text", text: line }] : [],
    })),
  };
}
