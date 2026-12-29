"use client";
import {
  type MouseEvent as ClickEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { flushSync } from "react-dom";
import { useTeam } from "@/components/shell-context";
import { useStrings } from "@/components/strings";
import { inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { langDir } from "@/lib/lang";
import { voiceColors } from "@/lib/palette";
import type { PointKind, Topic } from "@/lib/types";
import { he } from "@/strings/he";
import { addTaskFromLine, saveLine } from "../actions";
import { dirOf, drawnAt, mmss, places, plainClick, shown, unmarked } from "../shared";
import { onMoment, selectMoment } from "./moment";
import { ICON, initials, voiceText } from "./timeline";

/** One line of the transcript. `who` is the voice's name, or what the file called it when nobody has named it. */
export interface Line {
  n: number;
  voiceId: number;
  at: number | null;
  text: string;
  who: string;
  label: string;
  unnamed: boolean;
  unchecked: boolean;
}

const rows = () => document.querySelectorAll<HTMLElement>("#transcript > li[data-voice]");
/** Tells the timeline who the transcript now shows, "" for everyone. */
const tell = (who: string) => window.dispatchEvent(new CustomEvent("troop:picked", { detail: who }));
/** Moves the transcript list, never the page, so line n sits near the list's top. */
function scrollList(list: HTMLOListElement | null, n: number) {
  const line = n ? document.getElementById(`l${n}`) : null;
  if (list && line && !line.hidden) list.scrollTop = line.offsetTop - 90;
}

/** Which lines the search and the person leave, and the topic title to write above each. */
export function arrange(lines: Line[], topics: Topic[], words: string, who: string) {
  let last = -1;
  return lines.map((l) => {
    const hidden = (!!who && l.who !== who) || (!!words && !places(unmarked(l.text), words).length);
    let heading: string | null = null;
    if (!hidden && l.at !== null) {
      const at = l.at;
      // The first topic counts from the start of the recording, as on the timeline.
      const topic = topics.reduce((found, t, i) => (i === 0 || t.startSec <= at ? i : found), -1);
      if (topic >= 0 && topic !== last) {
        heading = topics[topic]?.title ?? null;
        last = topic;
      }
    }
    return { hidden, heading };
  });
}

/** The line heard at `time`: `current` stays when it starts just then. 0 when no line has started. */
export function lineAt(lines: Pick<Line, "n" | "at">[], time: number, current: number): number {
  const held = lines.find((l) => l.n === current)?.at;
  if (held !== undefined && held !== null && Math.abs(held - time) < 0.05) return current;
  let found = 0;
  for (const l of lines) if (l.at !== null && l.at <= time + 0.05) found = l.n;
  return found;
}

/** A plain click on a link to a line (#l3) is taken over: `reset` takes the filters off, then `go` opens the line. */
export function takeLineLink(event: MouseEvent, reset: () => void, go: (hash: string) => void) {
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#l"]');
  if (!link || !plainClick(event)) return;
  event.preventDefault();
  reset();
  go(link.getAttribute("href") ?? "");
}

/** Marks the words in the lines shown, without touching the text; older browsers go without. */
function mark(words: string) {
  if (!("highlights" in CSS)) return;
  const ranges: Range[] = [];
  for (const l of words ? rows() : []) {
    const text = l.querySelector("[data-text]")?.firstChild;
    if (l.hidden || !text) continue;
    // Searched without right-to-left marks or word joiners, so 'staging. pull' is still found; ranges move past them.
    const drawn = text.textContent ?? "";
    const plain = unmarked(drawn);
    const at = drawnAt(plain, drawn);
    for (const [start, end] of places(plain, words)) {
      const r = new Range();
      r.setStart(text, at(start));
      r.setEnd(text, at(end));
      ranges.push(r);
    }
  }
  CSS.highlights.set("found", new Highlight(...ranges));
}

/** One line. Memoised, so picking a line or typing does not draw a two-hour meeting again. */
const Row = memo(function Row({
  line,
  hidden,
  heading,
  current,
  color,
  kinds,
  filtered,
  sound,
  writing,
  oneOnOne,
  draft,
  onDraft,
  tools,
}: {
  line: Line;
  hidden: boolean;
  heading: string | null;
  current: boolean;
  color: string;
  /** The kinds of the points taken from this line, joined by commas. */
  kinds: string;
  filtered: boolean;
  sound: boolean;
  writing: boolean;
  oneOnOne: boolean;
  /** The words being fixed; null when they are not. */
  draft: string | null;
  onDraft: (draft: string | null) => void;
  tools: ReactNode;
}) {
  const strings = useStrings();
  const t = strings.transcript;
  const unchecked = strings.timeline.unchecked;
  const name = line.unnamed ? voiceText(line.label, strings.timeline) : line.who;
  const time = line.at === null ? "" : mmss(line.at);
  const label: Partial<Record<PointKind, string>> = {
    todo: strings.timeline.task,
    decision: oneOnOne ? strings.review.agreed : strings.timeline.decision,
    question: oneOnOne ? strings.review.followUps : strings.timeline.question,
  };
  return (
    <li
      id={`l${line.n}`}
      tabIndex={-1}
      data-who={line.who}
      data-voice={line.voiceId}
      hidden={hidden}
      // Off-screen lines are not laid out, so a two-hour transcript opens at once.
      className="outline-none [contain-intrinsic-size:auto_4rem] [content-visibility:auto]"
    >
      {heading && (
        <div className="px-3 pt-[18px] pb-[6px] text-[14px] text-dim">
          <bdi dir={dirOf(heading)}>{shown(heading)}</bdi>
        </div>
      )}
      <div
        data-row-line
        className={`flex cursor-pointer items-start gap-3 rounded-[10px] px-3 py-[10px] ${current ? "bg-sel" : "hover:bg-sel/55"}`}
      >
        <span
          aria-hidden
          className={`grid size-8 shrink-0 place-items-center rounded-full text-[13px] font-medium ${line.unnamed ? "border-[1.5px] border-dashed border-dim text-dim" : "text-[#ffffff]"}`}
          style={line.unnamed ? undefined : { backgroundColor: color }}
        >
          {line.unnamed ? "?" : initials(line.who)}
        </span>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-2 text-[14px]">
            {writing ? (
              <bdi className="font-semibold">{name}</bdi>
            ) : (
              <button
                type="button"
                data-fix={line.n}
                aria-label={`${name}${line.unchecked ? `, ${unchecked}` : ""}: ${t.changeWho(line.n)}`}
                className="min-w-0 text-start font-semibold hover:underline"
              >
                <bdi>{name}</bdi>
              </button>
            )}
            {line.unchecked && <span className="text-dim">{unchecked}</span>}
            {time &&
              (sound ? (
                <button
                  type="button"
                  dir="ltr"
                  data-at={line.at}
                  aria-label={t.playFrom(time)}
                  className="tabular-nums text-dim hover:text-ink hover:underline data-on:font-medium data-on:text-ink"
                >
                  {time}
                </button>
              ) : (
                <span dir="ltr" className="tabular-nums text-dim">
                  {time}
                </span>
              ))}
            {(kinds ? (kinds.split(",") as PointKind[]) : []).map((k) =>
              k === "change" ? (
                <span key={k} className="rounded-sm bg-sunk px-1.5 text-[13px]">
                  {strings.review.changes}
                </span>
              ) : (
                <svg key={k} role="img" aria-label={label[k]} width="14" height="14" viewBox="0 0 16 16">
                  <path
                    d={ICON[k][0]}
                    fill={ICON[k][1]}
                    stroke={ICON[k][2]}
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ),
            )}
          </div>
          <button
            type="button"
            data-pick
            aria-current={current ? "true" : undefined}
            hidden={draft !== null}
            dir={dirOf(line.text)}
            className="block w-full select-text text-start text-[17px] leading-[1.55]"
          >
            <bdi data-text>{shown(line.text)}</bdi>
          </button>
          {filtered && (
            <a href={`#l${line.n}`} className="text-sm text-dim underline underline-offset-2 hover:text-ink">
              {t.around}
            </a>
          )}
        </div>
      </div>
      {draft !== null && (
        <textarea
          aria-label={t.line}
          // biome-ignore lint/a11y/noAutofocus: opened by the Fix text button, to be typed in
          autoFocus
          dir={dirOf(draft)}
          rows={2}
          value={draft}
          maxLength={10_000}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onDraft(null);
          }}
          className="mx-3 my-1.5 block w-[calc(100%-24px)] rounded-[8px] border border-brand bg-ground px-3 py-[10px] text-[17px]"
        />
      )}
      {tools}
    </li>
  );
});

const CHIP = "min-h-9 rounded-full border border-line bg-ground px-[13px] text-[14px]";

/**
 * The transcript's column: its title and search, and every line. Search and filter work on the lines already on the
 * page, so a two-hour meeting is not sent to the browser a second time.
 */
export function Transcript({
  lines,
  lanes,
  people,
  unchecked,
  points,
  topics,
  sound,
  writing,
  oneOnOne,
  meetingId,
  from,
  children,
}: {
  lines: Line[];
  /** The timeline's lanes, in its order, for the same colours. */
  lanes: { name: string; voices: number[] }[];
  people: string[];
  /** The names that only a suggested voice has. */
  unchecked: string[];
  points: { line: number | null; kind: PointKind }[];
  topics: Topic[];
  sound: boolean;
  /** The transcript is being written again, so nothing of it can be changed. */
  writing: boolean;
  oneOnOne: boolean;
  meetingId: number;
  /** The data the page was drawn from. */
  from: Mode;
  /** The player. */
  children?: ReactNode;
}) {
  const strings = useStrings();
  const t = strings.transcript;
  const uiDir = langDir(strings === he ? "he" : "en");
  const [words, setWords] = useState("");
  const [who, setWho] = useState("");
  const [current, setCurrent] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const list = useRef<HTMLOListElement>(null);
  const held = useRef(0);
  const fixing = useRef(false);
  fixing.current = draft !== null;

  const choose = useCallback((n: number) => {
    if (held.current !== n) {
      setDraft(null);
      setError("");
    }
    held.current = n;
    setCurrent(n);
  }, []);

  // A person with no lines left (moved or merged away) is no filter: the select and the transcript show Everyone.
  const picked = people.includes(who) ? who : "";
  const sought = unmarked(words).trim();
  const seen = arrange(lines, topics, sought, picked);
  const count = seen.filter((s) => !s.hidden).length;
  const timed = lines.some((l) => l.at !== null);
  const nameOf = (p: string) => {
    const unnamed = lines.find((l) => l.who === p && l.unnamed);
    return unnamed ? voiceText(unnamed.label, strings.timeline) : p;
  };

  const laneNames = lanes.map((x) => x.name);
  const all = [...laneNames, ...new Set(lines.map((l) => l.who).filter((n) => !laneNames.includes(n)))];
  const colors = voiceColors(all, useTeam());
  const colorOf = (l: Line) => {
    const i = lanes.findIndex((x) => x.voices.includes(l.voiceId));
    return colors[i >= 0 ? i : all.indexOf(l.who)] ?? "var(--mut)";
  };
  const kinds = useMemo(() => {
    const byLine = Map.groupBy(points, (p) => p.line);
    return new Map([...byLine].map(([n, ps]) => [n, [...new Set(ps.map((p) => p.kind))].join(",")]));
  }, [points]);

  // `lines` is new each time the page is drawn again, as after a line's words change: they are marked again.
  useEffect(() => {
    if (lines) mark(picked || sought ? sought : "");
  }, [sought, picked, lines]);

  useEffect(() => {
    scrollList(list.current, current);
  }, [current]);

  useEffect(() => {
    const time = (e: Event) => {
      // Playing on must not take away words being typed.
      if (fixing.current) return;
      const n = lineAt(lines, (e as CustomEvent<number>).detail, held.current);
      if (n) choose(n);
    };
    window.addEventListener("troop:time", time);
    return () => window.removeEventListener("troop:time", time);
  }, [lines, choose]);

  useEffect(() => {
    const timers: number[] = [];
    const reset = () => {
      setWords("");
      setWho("");
      tell("");
    };
    // The line may still be hidden by the filter just taken off, so wait until it is there.
    const reach = (id: string, tries: number) => {
      const line = document.getElementById(id);
      if (!line) return;
      if (!line.getClientRects().length && tries > 0) {
        timers.push(window.setTimeout(() => reach(id, tries - 1), 20));
        return;
      }
      const box = line.parentElement;
      // A narrow screen has no scrolling list: there the page moves.
      if (box && box.scrollHeight > box.clientHeight) box.scrollTop = line.offsetTop - 90;
      else line.scrollIntoView();
      line.focus({ preventScroll: true });
    };
    const go = (hash: string) => {
      history.replaceState(null, "", hash);
      choose(Number(hash.slice(2)));
      timers.push(window.setTimeout(() => reach(hash.slice(1), 100), 0));
    };
    const hashed = () => {
      if (/^#l\d+$/.test(location.hash)) go(location.hash);
    };
    const click = (e: MouseEvent) => takeLineLink(e, reset, go);
    // A name pressed on the timeline.
    const asked = (e: Event) => {
      setWho((e as CustomEvent<string>).detail);
      history.replaceState(null, "", location.pathname);
    };
    const stopMoments = onMoment((m) => {
      if (!m.id || m.line === null) return;
      const n = m.line;
      // Drawn at once, so the list can move even when this line is already current.
      flushSync(() => {
        reset();
        choose(n);
      });
      scrollList(list.current, n);
    });
    window.addEventListener("troop:who", asked);
    document.addEventListener("click", click);
    window.addEventListener("hashchange", hashed);
    // A link from another page arrives with its hash; the browser's own history patch must be in place first.
    timers.push(window.setTimeout(hashed, 0));
    return () => {
      stopMoments();
      document.removeEventListener("click", click);
      window.removeEventListener("troop:who", asked);
      window.removeEventListener("hashchange", hashed);
      for (const timer of timers) clearTimeout(timer);
      if ("highlights" in CSS) CSS.highlights.delete("found");
    };
  }, [choose]);

  const click = (e: ClickEvent<HTMLOListElement>) => {
    const target = e.target as Element;
    const row = target.closest("[data-row-line]");
    const line = lines.find((l) => `l${l.n}` === row?.parentElement?.id);
    if (!line) return;
    // Play from here: the sound moves the timeline by itself.
    if (target.closest("button[data-at]")) return choose(line.n);
    if (target.closest("a, button:not([data-pick])")) return;
    // A click on the line being fixed keeps the words typed so far; choose() clears them only for another line.
    choose(line.n);
    if (line.at !== null) window.dispatchEvent(new CustomEvent("troop:seek", { detail: line.at }));
  };

  const run = (job: () => Promise<void>) =>
    start(async () => {
      setError("");
      try {
        await job();
      } catch {
        setError(strings.timeline.notSaved);
      }
    });
  const add = (l: Line) =>
    run(async () => {
      const r = await addTaskFromLine(meetingId, l.n, strings.review.newTask, from);
      if (!r.ok || !r.id) return setError(r.message);
      selectMoment({ id: r.id, line: l.n, at: l.at, play: false, edit: true });
    });
  const fix = (l: Line) => {
    if (draft === null) return setDraft(l.text);
    if (draft.trim() === l.text) return setDraft(null);
    run(async () => {
      const r = await saveLine(meetingId, l.n, draft, from);
      if (r.ok) setDraft(null);
      else setError(r.message);
    });
  };
  const tools = (l: Line) =>
    writing ? null : (
      <div className="flex flex-wrap items-center gap-2 ps-14 pe-3 pt-2 pb-3">
        <button type="button" disabled={busy} onClick={() => add(l)} className={CHIP}>
          {t.addTask}
        </button>
        <button type="button" disabled={busy} onClick={() => fix(l)} className={CHIP}>
          {draft === null ? t.fix : t.save}
        </button>
        {error && (
          <p role="alert" className="text-sm font-medium text-accent">
            <bdi>{error}</bdi>
          </p>
        )}
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-[10px] pt-[18px] pb-[10px]">
        <h2 className="flex-1 text-base font-semibold">{picked ? t.only(`\u2068${nameOf(picked)}\u2069`) : t.title}</h2>
        {!timed && people.length > 1 && (
          <select
            aria-label={t.whoTalking}
            value={picked}
            onChange={(e) => {
              setWho(e.target.value);
              tell(e.target.value);
            }}
            className={`${inputClass} w-auto! min-w-0 max-w-64`}
          >
            <option value="">{t.everyone}</option>
            {people.map((p) => (
              <option key={p} value={p}>
                {unchecked.includes(p) ? `${nameOf(p)}, ${strings.timeline.unchecked}` : nameOf(p)}
              </option>
            ))}
          </select>
        )}
        <input
          type="search"
          dir="auto"
          value={words}
          maxLength={100}
          aria-label={t.searchAria}
          placeholder={t.search}
          onChange={(e) => setWords(e.target.value)}
          className="h-11 w-[210px] max-w-full rounded-[8px] border border-line bg-ground px-[14px]"
        />
        <p role="status" className="sr-only">
          {!sought ? "" : count === 0 ? t.nothing : t.places(count)}
        </p>
        {children}
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: each line's words are a button, whose key press arrives here */}
      <ol
        ref={list}
        id="transcript"
        dir={dirOf(lines.map((l) => l.text).join(" "))}
        onClick={click}
        className="relative min-h-0 flex-1 overflow-y-auto pt-1 pb-[60px] [scrollbar-width:thin]"
      >
        {lines.map((l, i) => {
          const on = l.n === current;
          return (
            <Row
              key={l.n}
              line={l}
              hidden={seen[i]?.hidden ?? false}
              heading={seen[i]?.heading ?? null}
              current={on}
              color={colorOf(l)}
              kinds={kinds.get(l.n) ?? ""}
              filtered={!!(sought || picked)}
              sound={sound}
              writing={writing}
              oneOnOne={oneOnOne}
              draft={on && !writing ? draft : null}
              onDraft={setDraft}
              tools={on ? tools(l) : null}
            />
          );
        })}
        {count === 0 && (
          <li dir={uiDir} className="px-3 py-4 text-dim">
            {t.noMatch}
          </li>
        )}
      </ol>
    </div>
  );
}
