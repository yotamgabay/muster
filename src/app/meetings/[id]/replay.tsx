"use client";
import Link from "next/link";
import { type MouseEvent, memo, useCallback, useEffect, useRef, useState } from "react";
import { useTeam } from "@/components/shell-context";
import { Button, Panel } from "@/components/ui";
import { voiceColors } from "@/lib/palette";
import { LABELS } from "../document";
import { dirOf, shown, stamp } from "../shared";
import { around, type Lane, type Lanes, type Marker } from "./lanes";

export interface ReplayLine {
  n: number;
  at: number | null;
  who: string;
  text: string;
  unchecked?: boolean;
}

const KIND = { todo: "Task", decision: "Decision" } as const;

/** The player the Transcript tab holds. Replay has no player of its own, so it works the same way with or without sound. */
const player = () => document.getElementById("sound") as HTMLAudioElement | null;

/** One lane. Memoised, so the playhead ticking does not redraw every block. */
const Track = memo(function Track({
  lane,
  end,
  seek,
  now,
  color,
  word,
}: {
  lane: Lane;
  end: number;
  seek: (t: number) => void;
  now: () => number;
  color: string;
  word: string;
}) {
  const click = (e: MouseEvent<HTMLButtonElement>) => {
    const block = (e.target as Element).closest<HTMLElement>("[data-from]");
    if (block && e.currentTarget.contains(block)) return seek(Number(block.dataset.from));
    // A key press sends a click without a pointer position: the lane's next block, else its first.
    if (e.detail === 0) {
      const next = lane.blocks.find((b) => b.from > now()) ?? lane.blocks[0];
      if (next) seek(next.from);
      return;
    }
    const box = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - box.left) / box.width) * end);
  };
  return (
    <button
      type="button"
      onClick={click}
      aria-label={`Seek in ${lane.name}'s lane${lane.unchecked ? `, ${word}` : ""}`}
      className="relative block h-7 w-full cursor-pointer rounded-sm bg-sunk"
    >
      {lane.blocks.map((b) => (
        <span
          key={b.n}
          data-from={b.from}
          className="absolute inset-y-0 min-w-[2px] rounded-sm dark:brightness-150"
          style={{
            left: `${(b.from / end) * 100}%`,
            width: `${((b.to - b.from) / end) * 100}%`,
            backgroundColor: color,
          }}
        />
      ))}
    </button>
  );
});

/**
 * Replay of the meeting: a play button and the time, one lane per voice, numbered decisions and tasks above
 * the lanes, and the transcript lines around the time on the left.
 */
export function Replay({
  lines,
  lanes,
  markers,
  sound,
  dir,
  prompt,
}: {
  lines: ReplayLine[];
  lanes: Lanes;
  markers: (Marker & { who: string })[];
  sound: boolean;
  dir: "rtl" | "ltr";
  prompt: string | null;
}) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const clock = useRef(0);
  const { end } = lanes;
  const span = end || 1;
  const colors = voiceColors(
    lanes.lanes.map((l) => l.name),
    useTeam(),
  );
  const put = useCallback((t: number) => {
    clock.current = t;
    setTime(t);
  }, []);
  const now = useCallback(() => clock.current, []);

  useEffect(() => {
    const audio = sound ? player() : null;
    if (!audio) return;
    const moved = () => put(audio.currentTime);
    const start = () => setPlaying(true);
    const stop = () => setPlaying(false);
    setPlaying(!audio.paused);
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

  // Moves the time and the sound, but never starts or stops playing. Without sound it only moves the time.
  const seek = useCallback(
    (t: number) => {
      put(t);
      const audio = sound ? player() : null;
      if (!audio) return;
      audio.dispatchEvent(new Event("muster:seek"));
      audio.currentTime = t;
    },
    [sound, put],
  );

  const toggle = () => {
    const audio = player();
    if (!audio) return;
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  };

  const ratio = Math.min(1, time / span);
  const { current, from, to } = around(lines, time);
  const transcriptDir = dirOf(lines.map((l) => l.text).join(" "));
  // "not checked" in the meeting's language, the same as the document's.
  const word = LABELS[dir === "rtl" ? "he" : "en"].unchecked;

  return (
    <div className="grid gap-4">
      {prompt && (
        <Link href="?tab=summary" className="justify-self-start text-sm underline underline-offset-2 hover:text-ink">
          {prompt}
        </Link>
      )}
      <Panel>
        <div className="mb-4 flex items-center gap-3">
          {sound && (
            <Button onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
              <svg aria-hidden viewBox="0 0 12 12" className="size-3.5 fill-current">
                {playing ? <path d="M1.5 1h3v10h-3zM7.5 1h3v10h-3z" /> : <path d="M2 1 11 6 2 11z" />}
              </svg>
            </Button>
          )}
          <p className="text-sm tabular-nums">
            <span className="font-medium">{stamp(time)}</span> <span className="text-dim">/ {stamp(end)}</span>
          </p>
        </div>

        <div dir="ltr" className="relative [--label:6rem] sm:[--label:10rem]">
          <div className="relative">
            {markers.length > 0 && (
              <div className="flex">
                <p className="w-(--label) shrink-0 pe-3 text-sm text-dim">Decisions and tasks</p>
                <div
                  className="relative min-w-0 flex-1"
                  style={{ height: `${Math.max(0, ...markers.map((m) => m.row)) * 1.75 + 1.5}rem` }}
                >
                  {markers.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-label={`${KIND[m.kind]} ${m.n} at ${stamp(m.at)}`}
                      onClick={() => seek(m.at)}
                      className="absolute grid size-6 -translate-x-1/2 place-items-center rounded-full border border-line bg-panel text-xs font-medium tabular-nums hover:border-ink"
                      style={{ left: `${(m.at / span) * 100}%`, top: `${m.row * 1.75}rem` }}
                    >
                      {m.n}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {lanes.lanes.map((lane, i) => (
              <div key={`${lane.name}${lane.unchecked ? " not checked" : ""}`} className="mt-2 flex items-center">
                <p className="flex w-(--label) shrink-0 flex-col pe-3 text-sm sm:flex-row sm:flex-wrap sm:gap-1">
                  <bdi className="min-w-0 [overflow-wrap:anywhere] sm:truncate" title={lane.name}>
                    {lane.name}
                  </bdi>
                  {lane.unchecked && <span className="shrink-0 text-dim">{word}</span>}
                  <span className="shrink-0 tabular-nums text-dim" title="Estimated share of talk">
                    {lane.share}%
                  </span>
                  <span className="sr-only">estimated share of talk</span>
                </p>
                <div className="min-w-0 flex-1">
                  <Track lane={lane} end={span} seek={seek} now={now} color={colors[i] ?? ""} word={word} />
                </div>
              </div>
            ))}

            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 w-px bg-brand"
              style={{ left: `calc(var(--label) + (100% - var(--label)) * ${ratio})` }}
            />
          </div>

          <div className="mt-2 flex">
            <div className="w-(--label) shrink-0" />
            <div className="flex min-w-0 flex-1 justify-between text-xs tabular-nums text-dim">
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i}>{stamp((span * i) / 4)}</span>
              ))}
            </div>
          </div>
        </div>
      </Panel>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <ol dir={transcriptDir} className="min-w-0 space-y-1">
          {lines.slice(from, to).map((l, j) => {
            const i = from + j;
            const on = i === current;
            const at = l.at;
            return (
              <li
                key={l.n}
                aria-current={on ? "true" : undefined}
                className={`rounded-md px-2 py-1 ${on ? "bg-good-soft" : ""}`}
              >
                <p className="flex flex-wrap items-baseline gap-x-3 text-sm">
                  {at !== null && (
                    <button
                      type="button"
                      onClick={() => seek(at)}
                      aria-label={`Go to ${stamp(at)}`}
                      className="tabular-nums text-dim underline underline-offset-2 hover:text-ink"
                    >
                      {stamp(at)}
                    </button>
                  )}
                  <span className="font-medium">
                    <bdi>{l.who}</bdi>
                  </span>
                  {l.unchecked && <span className="text-dim">{word}</span>}
                </p>
                <p className="[overflow-wrap:anywhere]">
                  <bdi dir={dirOf(l.text)}>{shown(l.text)}</bdi>
                </p>
              </li>
            );
          })}
        </ol>

        <Panel title="Decisions and tasks">
          {markers.length > 0 ? (
            <ol dir={dir} className="-my-1 divide-y divide-line">
              {markers.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => seek(m.at)}
                    className="flex w-full items-start gap-3 py-2.5 text-start"
                  >
                    <span
                      aria-hidden
                      className="grid size-6 shrink-0 place-items-center rounded-full border border-line bg-panel text-xs font-medium tabular-nums"
                    >
                      {m.n}
                    </span>
                    <span className="min-w-0 flex-1">
                      <bdi dir={dirOf(m.text)} className="block [overflow-wrap:anywhere]">
                        {shown(m.text)}
                      </bdi>
                      <span className="text-sm text-dim">
                        {KIND[m.kind]}
                        {m.who && (
                          <>
                            {" · "}
                            <bdi>{m.who}</bdi>
                          </>
                        )}
                        {` · ${stamp(m.at)}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-dim">No decisions or tasks with a time yet.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
