"use client";
import { type MouseEvent, memo, useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useTeam } from "@/components/shell-context";
import { useStrings } from "@/components/strings";
import type { Mode } from "@/lib/db";
import { langDir } from "@/lib/lang";
import type { Guess } from "@/lib/meetings/store";
import { voiceColors } from "@/lib/palette";
import type { Topic } from "@/lib/types";
import { he } from "@/strings/he";
import { setVoice } from "../actions";
import { dirOf, shown, stamp } from "../shared";
import { BARS, groupMarks, type Lane, type Marker, step, wave } from "./lanes";
import { onMoment, selectMoment } from "./moment";

export interface TimelineLane extends Lane {
  /** What the file called the lane's first voice, such as "Speaker 1". */
  label: string;
  /** No voice of the lane has a person or a name. */
  unknown: boolean;
}
/** The voice the panel asks about. */
export interface Ask {
  voiceId: number;
  label: string;
  guesses: Guess[];
  remembered: boolean;
}

type Words = ReturnType<typeof useStrings>["timeline"];

/** "Speaker 4" from the file reads "Voice 4" here. */
export function voiceText(label: string, t: Words): string {
  const n = /^Speaker (\d+)$/.exec(label)?.[1];
  return n ? t.voice(Number(n)) : label || t.unknownVoice;
}

/** A namesake's role or number, as in "Dana (QA)", is not part of the initials. */
export const initials = (name: string) =>
  name
    .replace(/ \([^)]*\)$/, "")
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/** The icon of a moment: its path, fill and stroke. */
export const ICON = {
  decision: ["M8 1.500 14.500 8 8 14.500 1.500 8z", "var(--acc)", "var(--acc)"],
  todo: [
    "M3.500 2.500h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1M5.500 8.200l1.800 1.800 3.400-3.800",
    "none",
    "var(--ink)",
  ],
  question: [
    "M8 1.500a6.500 6.500 0 1 0 0 13a6.500 6.500 0 0 0 0-13M6.200 6.200a1.900 1.900 0 1 1 2.700 1.800c-.6.300-.9.600-.9 1.200M8 11.500v.1",
    "none",
    "var(--warn)",
  ],
  /** A moment the lead marked: the decision's diamond. */
  mark: ["M8 1.500 14.500 8 8 14.500 1.500 8z", "var(--acc)", "var(--acc)"],
} as const;

const RATES = [1, 1.5, 2];

/** The player the Transcript tab holds. The panel has no player of its own, so it works with or without sound. */
const player = () => document.getElementById("sound") as HTMLAudioElement | null;

/**
 * Moves to a task, decision or question, and plays from there when there is sound. The moving is `seek`; `play` is
 * null without sound.
 */
export function jumpTo(seek: (t: number) => void, at: number, play: (() => void) | null) {
  seek(at);
  play?.();
}

/**
 * One lane's waveform. Memoised, and told the played part in whole bars, so the playhead ticking does not build the
 * paths again.
 */
const Track = memo(function Track({
  lane,
  end,
  played,
  seek,
  now,
  color,
  label,
}: {
  lane: TimelineLane;
  end: number;
  /** How many of the bars are before the position. */
  played: number;
  seek: (t: number) => void;
  now: () => number;
  color: string;
  label: string;
}) {
  const click = (e: MouseEvent<HTMLButtonElement>) => {
    // A key press sends a click without a pointer position: the lane's next block, else its first.
    if (e.detail === 0) {
      const next = lane.blocks.find((b) => b.from > now()) ?? lane.blocks[0];
      if (next) seek(next.from);
      return;
    }
    const box = e.currentTarget.getBoundingClientRect();
    seek(Math.max(0, Math.min(end, ((e.clientX - box.left) / box.width) * end)));
  };
  const cut = (played / BARS) * end;
  return (
    <button type="button" onClick={click} aria-label={label} className="relative block h-[30px] min-w-0 flex-1">
      <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-line" />
      <svg
        aria-hidden
        viewBox="0 0 1000 30"
        preserveAspectRatio="none"
        fill="none"
        className={`relative block size-full ${lane.unknown ? "" : "dark:brightness-150"}`}
      >
        <path
          d={wave(lane.blocks, end, cut, Number.POSITIVE_INFINITY)}
          stroke={color}
          strokeOpacity=".38"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
        <path d={wave(lane.blocks, end, 0, cut)} stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </button>
  );
});

/** Asks who an unknown voice is, one voice at a time. One press names it in the whole meeting. */
export function WhoIs({ ask, lanes, from }: { ask: Ask | null; lanes: TimelineLane[]; from: Mode }) {
  const t = useStrings().timeline;
  const [named, setNamed] = useState<{ voiceId: number; who: string; name: string; remembered: boolean } | null>(null);
  const [error, setError] = useState<{ voiceId: number; message: string } | null>(null);
  const [busy, start] = useTransition();
  const pick = (a: Ask, g: Guess) =>
    start(async () => {
      try {
        const r = await setVoice(a.voiceId, g.memberId, g.memberId === null ? g.name : "", from, g.guestId);
        setError(r.ok ? null : { voiceId: a.voiceId, message: r.message });
        if (r.ok) setNamed({ voiceId: a.voiceId, who: voiceText(a.label, t), name: g.name, remembered: a.remembered });
      } catch {
        setError({ voiceId: a.voiceId, message: t.notSaved });
      }
    });
  // Said only while the voice still has that name: it can be changed again elsewhere on the page.
  const said = named && lanes.some((l) => l.name === named.name && l.voices.includes(named.voiceId)) ? named : null;
  return (
    <>
      {said && (
        <span role="status" className="font-medium text-ok">
          <bdi>{t.named(said.who, said.name)}</bdi>
          {said.remembered && ` ${t.knownNext}`}
        </span>
      )}
      {ask && ask.guesses.length > 0 && (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">
            <bdi>{t.whoIs(voiceText(ask.label, t))}</bdi>
          </span>
          {ask.guesses.map((g) => (
            <button
              key={g.memberId ?? `g${g.guestId}`}
              type="button"
              disabled={busy}
              onClick={() => pick(ask, g)}
              className="min-h-11 rounded-[8px] border border-line bg-ground px-[14px] font-medium whitespace-nowrap hover:border-brand"
            >
              <bdi>{g.name}</bdi>
            </button>
          ))}
        </span>
      )}
      {ask && error?.voiceId === ask.voiceId && error.message && (
        <span role="alert" className="text-accent">
          {error.message}
        </span>
      )}
    </>
  );
}

/**
 * The meeting on a timeline: topics, one lane per voice, the tasks, decisions and questions under the lanes, and the
 * player's controls. Time runs left to right in both languages.
 */
export function Timeline({
  lanes,
  end,
  marks,
  topics,
  sound,
  from,
  ask,
  lineOf,
}: {
  lanes: TimelineLane[];
  end: number;
  marks: Marker[];
  /** The transcript line of each mark, by its point's id. */
  lineOf?: Record<number, number | null>;
  topics: Topic[];
  sound: boolean;
  from: Mode;
  ask: Ask | null;
}) {
  const strings = useStrings();
  const t = strings.timeline;
  const lang = strings === he ? "he" : "en";
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [picked, setPicked] = useState("");
  const clock = useRef(0);
  const span = end || 1;
  const colors = voiceColors(
    lanes.map((l) => l.name),
    useTeam(),
  );
  const put = useCallback((at: number) => {
    clock.current = at;
    setTime(at);
    // The transcript follows the position.
    window.dispatchEvent(new CustomEvent("troop:time", { detail: at }));
  }, []);
  const now = useCallback(() => clock.current, []);

  useEffect(() => {
    const audio = sound ? player() : null;
    if (!audio) return;
    const moved = () => put(audio.currentTime);
    const start = () => setPlaying(true);
    const stop = () => setPlaying(false);
    setPlaying(!audio.paused);
    setRate(audio.playbackRate);
    audio.addEventListener("timeupdate", moved);
    audio.addEventListener("seeking", moved);
    audio.addEventListener("play", start);
    audio.addEventListener("pause", stop);
    return () => {
      audio.removeEventListener("timeupdate", moved);
      audio.removeEventListener("seeking", moved);
      audio.removeEventListener("play", start);
      audio.removeEventListener("pause", stop);
    };
  }, [sound, put]);

  // The transcript's filter can change there too, and the highlighted name follows it.
  useEffect(() => {
    const heard = (e: Event) => setPicked((e as CustomEvent<string>).detail);
    window.addEventListener("troop:picked", heard);
    return () => window.removeEventListener("troop:picked", heard);
  }, []);

  // Moves the time and the sound, but never starts or stops playing. Without sound it only moves the time.
  const seek = useCallback(
    (at: number) => {
      put(at);
      const audio = sound ? player() : null;
      if (!audio) return;
      audio.dispatchEvent(new Event("muster:seek"));
      audio.currentTime = at;
    },
    [sound, put],
  );

  // A line pressed in the transcript.
  useEffect(() => {
    const heard = (e: Event) => seek((e as CustomEvent<number>).detail);
    window.addEventListener("troop:seek", heard);
    return () => window.removeEventListener("troop:seek", heard);
  }, [seek]);

  const toggle = () => {
    const audio = player();
    if (!audio) return;
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  };
  const faster = () => {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? 1;
    const audio = player();
    if (audio) audio.playbackRate = next;
    setRate(next);
  };
  // A moment picked here or in the column below.
  useEffect(
    () =>
      onMoment((m) => {
        setSelected(m.id);
        if (m.at === null) return;
        const play = () =>
          player()
            ?.play()
            .catch(() => {});
        jumpTo(seek, m.at, m.play && sound ? play : null);
      }),
    [seek, sound],
  );

  const times = marks.map((m) => m.at);
  const move = (dir: "prev" | "next") => {
    const at = step(times, time, dir);
    const mark = marks.find((m) => m.at === at);
    if (mark) selectMoment({ id: mark.id, line: lineOf?.[mark.id] ?? null, at: mark.at, play: false });
  };
  // A second press on the picked name clears the filter.
  const filter = (name: string) => {
    const next = picked === name ? "" : name;
    setPicked(next);
    window.dispatchEvent(new CustomEvent("troop:who", { detail: next }));
  };

  const percent = (at: number) => Math.min(100, (at / span) * 100);
  const played = Math.max(0, Math.min(BARS, Math.ceil((time / span) * BARS - 0.5)));
  const kind = { todo: t.task, decision: t.decision, question: t.question };
  const quiet = "min-h-11 rounded-[8px] px-[10px] font-medium whitespace-nowrap hover:bg-sel disabled:opacity-40";

  return (
    <div dir="ltr" lang={lang} className="overflow-x-auto rounded-[14px] bg-side px-5 pt-[14px] pb-3">
      <div className="relative max-[900px]:min-w-[760px]">
        {topics.length > 0 && (
          <fieldset aria-label={t.topics} className="ms-[172px] flex h-[30px] min-w-0 gap-[3px]">
            {topics.map((topic, i) => {
              const start = i === 0 ? 0 : topic.startSec;
              const next = topics[i + 1]?.startSec;
              const on = time >= start && (next === undefined || time < next);
              return (
                <button
                  key={topic.startSec}
                  type="button"
                  onClick={() => seek(start)}
                  title={topic.title}
                  aria-current={on ? "true" : undefined}
                  className={`min-w-0 truncate rounded-[6px] px-[9px] text-[13px] hover:text-ink ${on ? "bg-sel font-semibold text-brand" : "bg-chap text-dim"}`}
                  style={{ flex: `${Math.max(0, (next ?? span) - start)} 1 0` }}
                >
                  <bdi dir={dirOf(topic.title)}>{shown(topic.title)}</bdi>
                </button>
              );
            })}
          </fieldset>
        )}

        <div className="relative mt-2">
          {lanes.map((lane, i) => {
            const name = lane.unknown ? voiceText(lane.label, t) : lane.name;
            const minutes =
              lane.seconds < 60 ? t.secs(Math.round(lane.seconds)) : t.mins(Math.round(lane.seconds / 60));
            return (
              <div key={lane.voices[0]} className="flex h-[34px] items-center">
                <button
                  type="button"
                  onClick={() => filter(lane.name)}
                  aria-pressed={picked === lane.name}
                  aria-label={`${t.filterBy(name)}${lane.unchecked ? `, ${t.unchecked}` : ""}`}
                  title={name}
                  className={`me-2 flex h-8 w-[164px] shrink-0 items-center ${lane.unchecked ? "gap-1.5" : "gap-[9px]"} rounded-[8px] px-1.5 text-start ${picked === lane.name ? "bg-sel text-brand" : "hover:bg-sel/55"}`}
                >
                  <span
                    aria-hidden
                    className={`grid size-6 shrink-0 place-items-center rounded-full text-[13px] font-medium ${lane.unknown ? "border border-dashed border-dim text-dim" : "text-[#ffffff]"}`}
                    style={lane.unknown ? undefined : { backgroundColor: colors[i] }}
                  >
                    {lane.unknown ? "?" : initials(lane.name)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={`min-w-0 ${lane.unchecked ? "truncate" : "line-clamp-2"} text-[14px] leading-4 font-medium [overflow-wrap:anywhere] ${lane.unknown ? "text-accent" : ""}`}
                    >
                      <bdi>{name}</bdi>
                    </span>
                    {lane.unchecked && (
                      <span className="whitespace-nowrap text-[13px] leading-4 text-dim">{t.unchecked}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-[13px] text-dim">
                    <bdi>{minutes}</bdi>
                  </span>
                </button>
                <Track
                  lane={lane}
                  end={span}
                  played={played}
                  seek={seek}
                  now={now}
                  color={lane.unknown ? "var(--mut)" : (colors[i] ?? "")}
                  label={t.seekLane(name)}
                />
              </div>
            );
          })}
          <div aria-hidden className="pointer-events-none absolute inset-y-0 start-[172px] end-0">
            <span className="absolute inset-y-0 w-[2px] bg-ink" style={{ left: `${percent(time)}%` }} />
          </div>
        </div>

        <div className="relative ms-[172px] h-[30px]">
          {groupMarks(marks, span).flatMap((group) =>
            group.map((m, j) => {
              const [d, fill, stroke] = ICON[m.kind];
              const text = m.kind === "mark" ? strings.live.marked : `${kind[m.kind]}: ${m.text}`;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => selectMoment({ id: m.id, line: lineOf?.[m.id] ?? null, at: m.at, play: true })}
                  aria-label={text}
                  aria-pressed={selected === m.id}
                  title={text}
                  className={`absolute top-[2px] grid h-[26px] w-6 place-items-center rounded-[6px] ${selected === m.id ? "bg-sel ring-2 ring-brand" : ""}`}
                  style={{ left: `calc(${percent(m.at)}% + ${j * 24 - group.length * 12}px)` }}
                >
                  <svg aria-hidden width="17" height="17" viewBox="0 0 16 16">
                    <path
                      d={d}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              );
            }),
          )}
        </div>
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-3 border-t border-line pt-[10px]">
        {sound && (
          <button
            type="button"
            onClick={toggle}
            aria-label={playing ? t.pause : t.play}
            className="grid size-11 place-items-center rounded-full bg-brand text-on-brand"
          >
            <svg aria-hidden width="18" height="18" viewBox="0 0 18 18" fill="currentColor">
              <path d={playing ? "M4 3h3.500v12H4zM10.500 3H14v12h-3.500z" : "M5 2.500v13l10.500-6.500z"} />
            </svg>
          </button>
        )}
        <span className="font-medium tabular-nums">
          {stamp(time)} <span className="font-normal text-dim">/ {stamp(end)}</span>
        </span>
        {sound && (
          <button type="button" onClick={faster} aria-label={`${t.speed} ${rate}×`} className={quiet}>
            {rate}×
          </button>
        )}
        <button
          type="button"
          onClick={() => move("prev")}
          disabled={step(times, time, "prev") === undefined}
          className={quiet}
        >
          <bdi>{t.prevM}</bdi>
        </button>
        <button
          type="button"
          onClick={() => move("next")}
          disabled={step(times, time, "next") === undefined}
          className={quiet}
        >
          <bdi>{t.nextM}</bdi>
        </button>
        <span className="flex-1" />
        <span dir={langDir(lang)} className="flex flex-wrap items-center gap-3">
          <WhoIs ask={ask} lanes={lanes} from={from} />
        </span>
      </div>
    </div>
  );
}
