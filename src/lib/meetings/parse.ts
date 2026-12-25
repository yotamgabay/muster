/** Reads the transcript files that transcription tools export: JSON, SRT, VTT and plain text. Pure; runs in the browser. */
import type { Transcript } from "../types";

interface Cue {
  who: string | null;
  at: number | null;
  end: number | null;
  text: string;
}

/** Hebrew exports wrap names and times in invisible direction marks. */
const DIRECTION_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const CLOCK = String.raw`(?:\d{1,2}:)?\d{1,3}:\d{2}(?:[.,]\d{1,3})?`;
const ARROW = new RegExp(String.raw`^\s*(${CLOCK})\s*-->\s*(${CLOCK})`);
/** "[00:01:05]", "00:01:05 - 00:01:09" and "(1:05)" at the start of a line. */
const LEADING_TIME = new RegExp(String.raw`^[[(]?(${CLOCK})(?:\s*(?:-->|->|-|–|—)\s*(${CLOCK}))?[\])]?\s*[-–—:|]?\s*`);
const TRAILING_TIME = new RegExp(
  String.raw`^(.{1,60}?)[\s,]*[[(]?(${CLOCK})(?:\s*(?:-->|->|-|–|—)\s*${CLOCK})?[\])]?\s*:?\s*$`,
);
const NAME_THEN_TIME = new RegExp(String.raw`^([^:[\]()]{1,60}?)\s*[[(](${CLOCK})[\])]\s*:\s*(.+)$`);
const GENERIC_NAME = /^(speaker|spk|voice|דובר|דוברת|משתתף|משתתפת)[\s_#-]*([\dA-Z]{1,3})?$/i;

/** Windows tools still write UTF-16 and the old Hebrew code page. */
export function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1255").decode(bytes);
  }
}

/** Returns null when the file holds nothing that reads as a transcript. */
export function parseTranscript(source: string): Transcript | null {
  const text = source.replace(DIRECTION_MARKS, "").replace(/\r\n?/g, "\n").trim();
  const cues = /^[[{]/.test(text) ? (fromJson(text) ?? fromText(text)) : fromText(text);
  return cues.length ? assemble(cues) : null;
}

export function clock(s: string): number {
  return s
    .replace(",", ".")
    .split(":")
    .reduce((sum, part) => sum * 60 + Number(part), 0);
}

/* JSON: every tool nests its segments differently, so look for the list rather than for one tool's shape. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const LISTS = ["segments", "utterances", "transcription", "transcript", "lines", "cues", "results", "data", "result"];

function fromJson(text: string): Cue[] | null {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return null;
  }
  return (segments(root, 0) ?? []).flatMap((s) => {
    const words = s.text ?? s.content ?? s.sentence;
    if (typeof words !== "string" || !words.trim()) return [];
    const { at, end } = times(s);
    return [{ who: speaker(s), at, end, text: words.trim() }];
  });
}
function segments(v: unknown, depth: number): Obj[] | null {
  if (Array.isArray(v)) {
    const rows = v.filter(isObj);
    return rows.some((r) => ["text", "content", "sentence"].some((k) => typeof r[k] === "string")) ? rows : null;
  }
  if (!isObj(v) || depth > 3) return null;
  for (const key of LISTS) {
    const found = segments(v[key], depth + 1);
    if (found) return found;
  }
  return null;
}
function times(s: Obj) {
  // whisper.cpp writes offsets in milliseconds; everything else uses seconds or a clock.
  if (isObj(s.offsets)) return { at: seconds(s.offsets.from, 1000), end: seconds(s.offsets.to, 1000) };
  if (s.start_ms !== undefined) return { at: seconds(s.start_ms, 1000), end: seconds(s.end_ms, 1000) };
  const pick = (...keys: string[]) => seconds(keys.map((k) => s[k]).find((x) => x !== undefined && x !== null));
  return {
    at: pick("start", "start_time", "startTime", "begin", "from", "timestamp"),
    end: pick("end", "end_time", "endTime", "stop", "to"),
  };
}
function seconds(v: unknown, per = 1): number | null {
  if (typeof v === "string" && new RegExp(`^${CLOCK}$`).test(v.trim())) return clock(v.trim());
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n / per : null;
}
function speaker(s: Obj): string | null {
  const v = s.speaker_name ?? s.speakerName ?? s.speaker ?? s.speaker_label ?? s.speaker_id ?? s.speakerId;
  const raw = isObj(v) ? (v.name ?? v.label ?? v.id) : v;
  if (typeof raw === "number") return `Speaker ${raw}`;
  if (typeof raw !== "string" || !raw.trim()) return null;
  return /^\d+$/.test(raw.trim()) ? `Speaker ${raw.trim()}` : raw.trim();
}

/* Subtitles and plain text */

function fromText(text: string): Cue[] {
  const lines = text.split("\n").map((l) => l.trim());
  const timed = lines.some((l) => ARROW.test(l));
  const cues = timed ? subtitles(lines) : plain(lines);
  return timed ? nameCues(cues) : cues;
}

function subtitles(lines: string[]): Cue[] {
  const cues: Cue[] = [];
  let cue: Cue | null = null;
  for (const [i, line] of lines.entries()) {
    const t = ARROW.exec(line);
    if (t) {
      cue = { who: null, at: clock(t[1] ?? ""), end: clock(t[2] ?? ""), text: "" };
      cues.push(cue);
    } else if (!line) cue = null;
    // A cue number that follows directly on the text belongs to the next cue.
    else if (cue && !(/^\d+$/.test(line) && ARROW.test(lines[i + 1] ?? ""))) cue.text = `${cue.text} ${line}`.trim();
  }
  for (const c of cues) {
    const voice = /^<v(?:\.[^\s>]+)?\s+([^>]+)>/.exec(c.text);
    if (voice) c.who = voice[1]?.trim() ?? null;
    c.text = c.text.replace(/<[^>]*>/g, "").trim();
  }
  return cues.filter((c) => c.text);
}

/** "[Speaker 1] …" and "Speaker 1: …". An unlabelled cue stays unknown: a wrong name is worse than none. */
function nameCues(cues: Cue[]): Cue[] {
  const names = knownNames(cues.map((c) => c.text));
  return cues.flatMap((c) => {
    if (c.who) return [c];
    const { who, rest } = splitName(c.text, names);
    return rest ? [{ ...c, who, text: rest }] : [];
  });
}

/** A bare "Word:" is a name only when it is generic or comes back, or "Note:" would become a person. */
function knownNames(texts: string[]): Set<string> {
  const seen = new Map<string, number>();
  for (const t of texts) {
    const m = /^([^:[\]()]{1,40}):(?:\s|$)/.exec(t)?.[1]?.trim();
    if (m && m.split(/\s+/).length <= 4) seen.set(m, (seen.get(m) ?? 0) + 1);
  }
  return new Set([...seen].filter(([name, n]) => n > 1 || GENERIC_NAME.test(name)).map(([name]) => name));
}
function splitName(text: string, names: Set<string>): { who: string | null; rest: string } {
  const bracket = /^[[(]([^\])]{1,60})[\])]\s*:?\s*(.*)$/s.exec(text);
  const inside = bracket?.[1]?.trim() ?? "";
  if (bracket && (GENERIC_NAME.test(inside) || names.has(inside))) return { who: inside, rest: bracket[2] ?? "" };
  const colon = text.indexOf(":");
  const name = text.slice(0, colon).trim();
  if (colon > 0 && names.has(name)) return { who: name, rest: text.slice(colon + 1).trim() };
  return { who: null, rest: text };
}

/** Plain text: a time and a name may lead the line, or stand on a line of their own above it. */
function plain(lines: string[]): Cue[] {
  const rows = lines.filter(Boolean).map((line) => {
    const swapped = NAME_THEN_TIME.exec(line);
    if (swapped) return { at: clock(swapped[2] ?? ""), end: null, text: `${swapped[1]}: ${swapped[3]}` };
    const lead = LEADING_TIME.exec(line);
    if (lead) {
      const end = lead[2] ? clock(lead[2]) : null;
      return { at: clock(lead[1] ?? ""), end, text: line.slice(lead[0].length) };
    }
    const tail = TRAILING_TIME.exec(line);
    if (tail && (tail[1] ?? "").split(/\s+/).length <= 4)
      return { at: clock(tail[2] ?? ""), end: null, text: `${(tail[1] ?? "").replace(/:$/, "")}:` };
    return { at: null, end: null, text: line };
  });
  const names = knownNames(rows.map((r) => r.text));
  const cues: Cue[] = [];
  let who: string | null = null;
  let at: number | null = null;
  for (const r of rows) {
    const s = GENERIC_NAME.test(r.text) ? { who: r.text, rest: "" } : splitName(r.text, names);
    if (s.who) who = s.who;
    if (r.at !== null) at = r.at;
    if (!s.rest) continue; // a heading: its name and time go to the text below
    cues.push({ who, at, end: r.end, text: s.rest });
    at = null;
  }
  return cues;
}

const PARAGRAPH = 500;
const PAUSE = 4;

/** Tools cut speech every few seconds. Joining what one voice says in a row keeps it readable, and small. */
function assemble(cues: Cue[]): Transcript {
  const voices: string[] = [];
  const lines: Transcript["lines"] = [];
  let last = -1;
  let end: number | null = null;
  let seconds = 0;
  for (const c of cues) {
    const label = c.who ?? "";
    let voice = voices.indexOf(label);
    if (voice < 0) voice = voices.push(label) - 1;
    const prev = lines.at(-1);
    const near = c.at === null || end === null || c.at - end <= PAUSE;
    if (prev && voice === last && near && prev.text.length + c.text.length < PARAGRAPH) prev.text += ` ${c.text}`;
    else lines.push({ voice, at: c.at, text: c.text });
    last = voice;
    end = c.end ?? c.at ?? end;
    seconds = Math.max(seconds, end ?? 0);
  }
  return { voices, lines, seconds: Math.round(seconds) };
}
