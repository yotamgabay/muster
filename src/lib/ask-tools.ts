/**
 * The read-only tools of Ask Shlomi's chat. Each tool reads what Troop has stored and returns flat rows. Every row has a
 * `ref` the answer may cite and an `href` to the page it links to; both are made here, never by the model. Nothing
 * here writes. Server only. `runTool` never throws.
 */

import { dayRange, isDay, toDay } from "./dates";
import { connectedSources, getMode, listPullActivity, loadSnapshot } from "./db";
import { type Note as KnowledgeNote, listNotes as listKnowledge } from "./knowledge/store";
import {
  listAllPoints,
  listAllVoices,
  listTeamWords,
  type MeetingRow,
  meetingRows,
  searchLines,
} from "./meetings/store";
import type { TeamWord } from "./meetings/words";
import { memberName } from "./member-name";
import { issueFlows, statusOn } from "./metrics";
import { reviewFigures } from "./reviews";
import type { MeetingPoint, Member, PullActivity, Snapshot, Voice } from "./types";

export type Cell = string | number | boolean | null;
/** One result row. `label` is the short name a source chip shows. */
export interface Row {
  ref: string;
  href: string;
  label: string;
  [field: string]: Cell;
}
export type ToolResult = { total: number; rows: Row[] } | { error: string };

/** What the tools read. Loaded once per question by `loadData`. */
export interface ToolData {
  snapshot: Snapshot;
  activity: PullActivity[];
  meetings: MeetingRow[];
  voices: Voice[];
  points: MeetingPoint[];
  words: TeamWord[];
  notes: KnowledgeNote[];
}

export const TOOLS = [
  "people",
  "presence",
  "tickets",
  "pulls",
  "review_figures",
  "meetings",
  "meeting",
  "transcripts",
  "tasks",
  "team_words",
  "knowledge",
] as const;
export type ToolName = (typeof TOOLS)[number];

/** The tools and their arguments, as the model reads them. */
export const TOOL_HELP: Record<ToolName, string> = {
  people: "people: the active team members. No arguments.",
  presence: "presence: from, to (YYYY-MM-DD, at most 92 days), person (optional). One row per person per day.",
  tickets:
    "tickets: person, state (finished, inProgress, blocked), text, key, from, to (days the work started or finished).",
  pulls: "pulls: person, state (finished, inProgress), text, from, to (days opened).",
  review_figures: "review_figures: from, to (required), person. Reviews and response times per person, in name order.",
  meetings: "meetings: from, to, person, text (title).",
  meeting: "meeting: id (from a meetings row). The summary and its points, to-dos and decisions.",
  transcripts: "transcripts: text (words said in meetings). Up to 50 lines.",
  tasks: "tasks: person, done (true or false). To-dos from meetings.",
  team_words: "team_words: the team's spelling corrections for transcripts. No arguments.",
  knowledge: "knowledge: text (the team's kept notes). No arguments.",
};
const KEYS: Record<ToolName, readonly string[]> = {
  people: [],
  presence: ["from", "to", "person"],
  tickets: ["person", "state", "text", "key", "from", "to"],
  pulls: ["person", "state", "text", "from", "to"],
  review_figures: ["from", "to", "person"],
  meetings: ["from", "to", "person", "text"],
  meeting: ["id"],
  transcripts: ["text"],
  tasks: ["person", "done"],
  team_words: [],
  knowledge: ["text"],
};
const MAX_DAYS = 92;
const MAX_SUMMARY = 4000;
const MAX_LINES = 50;

type Args = Record<string, unknown>;

/**
 * The stored data for one question. GitHub rows are left out while GitHub is off, the same rule as the GET route.
 * Namesakes and names come from memberName, so a row always names the person the way the app shows them.
 */
export function loadData(): ToolData {
  const githubOff = !(getMode() === "demo" || connectedSources().includes("github"));
  const snapshot = loadSnapshot();
  return {
    snapshot: githubOff ? { ...snapshot, pulls: [] } : snapshot,
    activity: githubOff ? [] : listPullActivity(),
    meetings: meetingRows(),
    voices: listAllVoices(),
    points: listAllPoints(),
    words: listTeamWords(),
    notes: listKnowledge(),
  };
}

/** A day from an ISO time, or the day itself. Null when there is no valid time. */
function dayOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : toDay(new Date(t));
}
/** A day in the span. With no bounds every row is in; with a bound a row with no day is out. */
const within = (day: string | null, from: string, to: string) =>
  (!from && !to) || (day !== null && (!from || day >= from) && (!to || day <= to));
const row = (ref: string, href: string, label: string, fields: Record<string, Cell>): Row => ({
  ref,
  href,
  label,
  ...fields,
});
const byPerson = (x: Row, y: Row) =>
  String(x.person ?? "").localeCompare(String(y.person ?? "")) ||
  String(x.day ?? "").localeCompare(String(y.day ?? ""));

function text(a: Args, key: string): string {
  const v = a[key];
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new Error(`${key} must be text.`);
  return v.trim();
}
function day(a: Args, key: string): string {
  const v = text(a, key);
  if (v !== "" && !isDay(v)) throw new Error(`${key} must be a day as YYYY-MM-DD.`);
  return v;
}
function period(a: Args, required: boolean): { from: string; to: string } {
  const from = day(a, "from");
  const to = day(a, "to");
  if (required && (!from || !to)) throw new Error("from and to are needed, as YYYY-MM-DD.");
  if (from && to && from > to) throw new Error("from is after to.");
  return { from, to };
}
function flag(a: Args, key: string): boolean | undefined {
  const v = a[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") throw new Error(`${key} must be true or false.`);
  return v;
}
function oneOf<T extends string>(a: Args, key: string, allowed: readonly T[]): T | "" {
  const v = text(a, key);
  if (v !== "" && !(allowed as readonly string[]).includes(v))
    throw new Error(`${key} must be one of ${allowed.join(", ")}.`);
  return v as T | "";
}

/**
 * Runs one tool by name with the model's arguments. A bad name or arguments give `{error}` that says what to fix.
 * Rows are in the order the tool gives; per-person rows are in name order.
 */
export function runTool(name: unknown, args: unknown, data: ToolData, now: Date): ToolResult {
  try {
    if (typeof name !== "string" || !(TOOLS as readonly string[]).includes(name))
      return { error: `There is no tool named ${String(name)}.` };
    const tool = name as ToolName;
    if (args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args)))
      return { error: "The arguments must be an object." };
    const a: Args = (args as Args | undefined) ?? {};
    const extra = Object.keys(a).find((k) => !KEYS[tool].includes(k));
    if (extra !== undefined) return { error: `${tool} takes no argument ${extra}.` };

    const { snapshot } = data;
    const names = new Map(snapshot.members.map((m) => [m.id, memberName(m, snapshot.members)]));
    const nameOf = (id: number | null) => (id === null ? "" : (names.get(id) ?? ""));
    /** The person named by `person`, matched on the name the app shows. Null when none was asked for. */
    const personOf = (): Member | null => {
      const wanted = text(a, "person");
      if (wanted === "") return null;
      const hits = snapshot.members.filter((m) => names.get(m.id) === wanted);
      const [hit] = hits;
      if (!hit || hits.length !== 1) throw new Error(`No one named ${wanted} is on the team.`);
      return hit;
    };
    const result = (rows: Row[]): ToolResult => ({ total: rows.length, rows });

    switch (tool) {
      case "people":
        return result(
          snapshot.members
            .filter((m) => m.active)
            .map((m) => row(`person:${m.id}`, `/people/${m.id}`, nameOf(m.id), { name: nameOf(m.id), role: m.role }))
            .sort(byPerson),
        );

      case "presence": {
        const { from, to } = period(a, true);
        if (dayRange(from, to).length > MAX_DAYS) throw new Error(`Ask for at most ${MAX_DAYS} days at a time.`);
        const who = personOf();
        const people = who ? [who] : snapshot.members.filter((m) => m.active);
        const days = dayRange(from, to);
        return result(
          people
            .flatMap((m) =>
              days.map((d) =>
                row(`presence:${m.id}:${d}`, `/presence?month=${d.slice(0, 7)}`, `${nameOf(m.id)} ${d}`, {
                  person: nameOf(m.id),
                  day: d,
                  status: statusOn(snapshot, m.id, d) ?? "unmarked",
                }),
              ),
            )
            .sort(byPerson),
        );
      }

      case "tickets": {
        const who = personOf();
        const state = oneOf(a, "state", ["finished", "inProgress", "blocked"] as const);
        const words = text(a, "text").toLowerCase();
        const key = text(a, "key").toLowerCase();
        const { from, to } = period(a, false);
        return result(
          issueFlows(snapshot, now)
            .filter((f) => {
              if (who && f.memberId !== who.id) return false;
              if (state === "finished" && f.doneAt === null) return false;
              if (state === "inProgress" && (f.doneAt !== null || f.devStartedAt === null)) return false;
              if (state === "blocked" && f.blockedSince === null) return false;
              if (key && f.issue.key.toLowerCase() !== key) return false;
              if (words && !f.issue.summary.toLowerCase().includes(words)) return false;
              return [dayOf(f.devStartedAt), dayOf(f.doneAt)].some((d) => within(d, from, to));
            })
            .map((f) =>
              row(`ticket:${f.issue.key}`, f.issue.url, `${f.issue.key} ${f.issue.summary}`, {
                key: f.issue.key,
                title: f.issue.summary,
                status: f.issue.status,
                person: nameOf(f.memberId),
                started: dayOf(f.devStartedAt),
                done: dayOf(f.doneAt),
                blockedSince: dayOf(f.blockedSince),
                devDays: f.devDays,
                cycleDays: f.cycleDays,
                ageDays: f.ageDays,
              }),
            ),
        );
      }

      case "pulls": {
        const who = personOf();
        const state = oneOf(a, "state", ["finished", "inProgress"] as const);
        const words = text(a, "text").toLowerCase();
        const { from, to } = period(a, false);
        return result(
          snapshot.pulls
            .filter((p) => {
              if (who && (!who.githubLogin || p.author !== who.githubLogin)) return false;
              const finished = p.mergedAt !== null || p.closedAt !== null;
              if (state === "finished" && !finished) return false;
              if (state === "inProgress" && finished) return false;
              if (words && !`${p.title} ${p.repo}`.toLowerCase().includes(words)) return false;
              return within(dayOf(p.createdAt), from, to);
            })
            .map((p) =>
              row(`pull:${p.id}`, p.url, `${p.id} ${p.title}`, {
                id: p.id,
                title: p.title,
                author: p.author,
                person: nameOf(snapshot.members.find((m) => m.githubLogin === p.author)?.id ?? null),
                state: p.mergedAt ? "merged" : p.closedAt ? "closed" : p.draft ? "draft" : "open",
                opened: dayOf(p.createdAt),
                finished: dayOf(p.mergedAt ?? p.closedAt),
                additions: p.additions,
                deletions: p.deletions,
              }),
            ),
        );
      }

      case "review_figures": {
        const who = personOf();
        const { from, to } = period(a, true);
        return result(
          reviewFigures(snapshot, data.activity, from, to)
            .filter((f) => !who || f.memberId === who.id)
            .map((f) =>
              row(`review:${f.memberId}`, `/people/${f.memberId}`, nameOf(f.memberId), {
                person: nameOf(f.memberId),
                reviewsGiven: f.reviewsGiven,
                commentsGiven: f.commentsGiven,
                commentsReceived: f.commentsReceived,
                responseMedianHours: f.response.median,
                responseP85Hours: f.response.p85,
                answered: f.response.n,
              }),
            )
            .sort(byPerson),
        );
      }

      case "meetings": {
        const who = personOf();
        const { from, to } = period(a, false);
        const words = text(a, "text").toLowerCase();
        return result(
          data.meetings
            .filter(
              (m) =>
                (!who || m.people.includes(who.id)) &&
                (!words || m.title.toLowerCase().includes(words)) &&
                within(m.day, from, to),
            )
            .map((m) =>
              row(`meeting:${m.id}`, `/meetings/${m.id}`, m.title, {
                title: m.title,
                day: m.day,
                kind: m.kind,
                people: m.people.map(nameOf).filter(Boolean).join(", "),
              }),
            ),
        );
      }

      case "meeting": {
        const v = a.id;
        const id = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : Number.NaN;
        if (!Number.isInteger(id)) throw new Error("id must be a meeting id from a meetings result.");
        const meeting = data.meetings.find((m) => m.id === id);
        if (!meeting) throw new Error(`There is no meeting with id ${id}.`);
        // Open points first, then done ones, each in the order they were written.
        const points = data.points
          .filter((p) => p.meetingId === id)
          .sort((x, y) => Number(x.done) - Number(y.done) || x.id - y.id)
          .map((p) =>
            row(`point:${p.id}`, p.line ? `/meetings/${id}#l${p.line}` : `/meetings/${id}`, `${p.kind}: ${p.text}`, {
              kind: p.kind,
              text: p.text,
              owner: p.owner || nameOf(p.memberId),
              done: p.done,
            }),
          );
        const head = row(`meeting:${id}`, `/meetings/${id}`, meeting.title, {
          title: meeting.title,
          day: meeting.day,
          kind: meeting.kind,
          summary: meeting.summary.slice(0, MAX_SUMMARY),
        });
        return result([head, ...points]);
      }

      case "transcripts": {
        const words = text(a, "text");
        if (words === "") throw new Error("text is needed: the words to find in the transcripts.");
        return result(
          searchLines(words, MAX_LINES).map((h) =>
            row(`line:${h.meetingId}:${h.n}`, `/meetings/${h.meetingId}#l${h.n}`, `${h.title} · ${h.who}`, {
              meeting: h.title,
              day: h.day,
              who: h.who,
              text: h.text,
            }),
          ),
        );
      }

      case "tasks": {
        const who = personOf();
        const done = flag(a, "done");
        const voices = new Map(data.voices.map((v) => [v.id, v]));
        const meetings = new Map(data.meetings.map((m) => [m.id, m]));
        // The owner of a to-do: its own member, else the member of its confirmed voice. Suggested voices own nothing.
        const ownerOf = (p: MeetingPoint): number | null => {
          const voice = p.voiceId === null ? undefined : voices.get(p.voiceId);
          return p.memberId ?? (voice && !voice.suggested ? voice.memberId : null);
        };
        return result(
          data.points
            .filter((p) => p.kind === "todo")
            .filter((p) => (!who || ownerOf(p) === who.id) && (done === undefined || p.done === done))
            .map((p) => {
              const meeting = meetings.get(p.meetingId);
              return row(`task:${p.id}`, `/meetings/${p.meetingId}${p.line ? `#l${p.line}` : ""}`, p.text, {
                text: p.text,
                person: nameOf(ownerOf(p)),
                meeting: meeting?.title ?? "",
                day: meeting?.day ?? null,
                done: p.done,
              });
            })
            .sort(byPerson),
        );
      }

      case "team_words":
        return result(
          data.words.map((w) =>
            row(`word:${w.id}`, "/meetings", `${w.heard} → ${w.word}`, { heard: w.heard, word: w.word }),
          ),
        );

      case "knowledge": {
        const words = text(a, "text").toLowerCase();
        return result(
          data.notes
            .filter((n) => !words || `${n.topic} ${n.text}`.toLowerCase().includes(words))
            .map((n) => row(`note:${n.id}`, "/knowledge", n.topic, { topic: n.topic, day: n.day, text: n.text })),
        );
      }
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The tool failed." };
  }
}
