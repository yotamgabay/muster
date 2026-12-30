"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useStrings } from "@/components/strings";
import { Button } from "@/components/ui";
import { he } from "@/strings/he";
import { askSummary } from "../actions";
import { mark, pause, stop, useRecorder } from "../recorder";
import { dirOf, mmss, NOT_ANSWERING, NOT_SAVED, shown } from "../shared";
import { wave } from "./lanes";
import { Back, Columns, Screen, useDate } from "./review";
import { ICON } from "./timeline";

/** The last quarter of a minute: a reading for every half second of sound. */
const READINGS = 30;

/** What is on the page while no recording of this meeting goes on in this tab. */
export function UnlessLive({ id, children }: { id: number; children: ReactNode }) {
  return useRecorder("id").id === id ? null : children;
}

/** Nobody is told apart while recording, so there is one unknown speaker. */
function Unknown({ size }: { size: string }) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full border border-dashed border-dim text-[13px] font-medium text-dim ${size}`}
    >
      ?
    </span>
  );
}

function Diamond() {
  const [d, fill, stroke] = ICON.mark;
  return (
    <svg aria-hidden width="17" height="17" viewBox="0 0 16 16">
      <path d={d} fill={fill} stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** One lane of sound and the lead's marks. Time runs left to right in both languages, and nothing here is pressed. */
function LiveTimeline() {
  const strings = useStrings();
  const t = strings.timeline;
  const { seconds, blocks, marks } = useRecorder();
  const span = Math.max(45, seconds);
  const heard = blocks.reduce((sum, b) => sum + b.to - b.from, 0);
  const percent = (at: number) => Math.min(100, (at / span) * 100);
  return (
    <div
      dir="ltr"
      lang={strings === he ? "he" : "en"}
      className="overflow-x-auto rounded-[14px] bg-side px-5 pt-[14px] pb-3"
    >
      <div className="relative max-[900px]:min-w-[760px]">
        <div className="relative mt-2">
          <div data-lane className="flex h-[34px] items-center">
            <div className="me-2 flex h-8 w-[164px] shrink-0 items-center gap-[9px] px-1.5">
              <Unknown size="size-6" />
              <span className="min-w-0 flex-1 line-clamp-2 text-[14px] leading-4 font-medium text-accent">
                <bdi>{t.unknownVoice}</bdi>
              </span>
              <span className="shrink-0 text-[13px] text-dim">
                <bdi>{heard < 60 ? t.secs(Math.round(heard)) : t.mins(Math.round(heard / 60))}</bdi>
              </span>
            </div>
            <div className="relative block h-[30px] min-w-0 flex-1">
              <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-line" />
              <svg
                aria-hidden
                viewBox="0 0 1000 30"
                preserveAspectRatio="none"
                fill="none"
                className="relative block size-full"
              >
                <path
                  d={wave(blocks, span, 0, Number.POSITIVE_INFINITY)}
                  stroke="var(--mut)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            </div>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 start-[172px] end-0">
            <span className="absolute inset-y-0 w-[2px] bg-accent" style={{ left: `${percent(seconds)}%` }} />
          </div>
        </div>
        <div aria-hidden className="relative ms-[172px] h-[30px]">
          {marks.map((at) => (
            <span
              key={at}
              className="absolute top-[2px] grid h-[26px] w-6 place-items-center"
              style={{ left: `calc(${percent(at)}% - 12px)` }}
            >
              <Diamond />
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The words as they are heard, the unfinished utterance last. */
function LiveWords() {
  const strings = useStrings();
  const t = strings.live;
  const { words, lines, now, saved } = useRecorder();
  const [hidden, setHidden] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: goes to the newest words when they change, and only then
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [lines, now, hidden]);
  const rows: { at: number | null; text: string }[] = now ? [...lines, { at: null, text: now }] : lines;
  return (
    <>
      <div className="flex flex-wrap items-center gap-[10px] pt-[18px] pb-[10px]">
        <h2 className="flex-1 text-base font-semibold">{t.transcript}</h2>
        <button type="button" onClick={() => setHidden(!hidden)} className="min-h-8 underline underline-offset-[3px]">
          {hidden ? t.show : t.hide}
        </button>
      </div>
      <div
        ref={list}
        dir={rows.length ? dirOf(rows.map((r) => r.text).join(" ")) : undefined}
        className="min-h-0 flex-1 overflow-y-auto pt-1 pb-[60px] max-[900px]:max-h-[60vh]"
      >
        {!hidden &&
          rows.map((l, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: lines are only added at the end
              key={i}
              className="flex items-start gap-3 rounded-[10px] px-3 py-[10px] [contain-intrinsic-size:auto_4.5rem] [content-visibility:auto]"
            >
              <Unknown size="size-7" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm">
                  {l.at !== null && <span className="tabular-nums text-dim">{mmss(l.at)}</span>}
                  <b className="font-semibold">{strings.timeline.unknownVoice}</b>
                </p>
                <p dir={dirOf(l.text)} className="text-[17px] leading-[1.55] [overflow-wrap:anywhere]">
                  {shown(l.text)}
                </p>
              </div>
            </div>
          ))}
        {!hidden && !rows.length && (
          <p className="px-3 py-4 text-dim">{words === null && saved > 0 ? t.noLive : t.empty}</p>
        )}
      </div>
    </>
  );
}

/** The screen of a meeting being recorded in this tab. `children` show under the lead's marks. */
export function LiveRoom({
  meetingId,
  title,
  day,
  today,
  people,
  children,
}: {
  meetingId: number;
  title: string;
  day: string;
  today: string;
  /** The people in the meeting besides the lead, by name. */
  people: string[];
  children?: ReactNode;
}) {
  const t = useStrings().live;
  const { status, seconds, saved, level, problem, marks } = useRecorder();
  const date = useDate(day, today);
  const [heard, setHeard] = useState<number[]>([]);
  // One reading per piece: `seconds` grows with each of them, also when the level stays the same.
  const [last, setLast] = useState(seconds);
  if (seconds !== last) {
    setLast(seconds);
    setHeard([...heard, level].slice(-READINGS));
  }
  // A short silence is somebody thinking; a quarter of a minute may be the wrong microphone.
  const quiet = status === "on" && heard.length === READINGS && Math.max(...heard) < 0.01;
  const said = problem === NOT_ANSWERING ? t.notAnswering : problem === NOT_SAVED ? t.notSaved : problem;
  const saving = status === "saving";
  const sub = [date, saved > 0 ? t.savedTo(mmss(saved)) : "", status === "paused" ? t.paused : saving ? t.saving : ""];
  // The people line is one line; its full text stays in the title attribute.
  const line = people.length ? t.andYou(people.join(", ")) : "";
  const finish = () => {
    // Asked for first and not waited on: the recording stops whether or not Troop takes the request.
    void askSummary(meetingId).catch(() => null);
    void stop();
  };
  return (
    <Screen fill inner>
      <header className="flex flex-wrap items-center gap-4 px-8 pt-[18px] pb-[14px]">
        <Back />
        <div className="min-w-0 flex-[1_1_260px]">
          <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">
            <bdi>{shown(title)}</bdi>
          </h1>
          {line && (
            <p dir={dirOf(line)} title={line} className="truncate text-sm text-dim">
              {line}
            </p>
          )}
        </div>
        <span
          dir="ltr"
          role="timer"
          className="flex items-center gap-[10px] text-[22px] font-semibold tabular-nums text-spark"
        >
          <span aria-hidden className="size-3 rounded-full bg-spark" />
          {mmss(seconds)}
        </span>
        <Button disabled={saving} onClick={() => mark()}>
          {t.mark}
        </Button>
        <Button kind="primary" disabled={saving} onClick={finish}>
          {t.stopSum}
        </Button>
      </header>
      <p role="status" className="mx-8 mb-3 rounded-md bg-warn-soft px-3 py-2 font-medium empty:hidden">
        {said || (quiet ? t.quiet : "")}
      </p>
      <div className="px-8">
        <LiveTimeline />
      </div>
      <Columns
        fill
        left={
          <>
            <div className="flex min-h-8 items-center gap-4">
              <h2 className="flex-1 text-lg font-semibold">{t.caught}</h2>
              <button
                type="button"
                disabled={saving}
                onClick={() => pause(status === "on")}
                className="min-h-8 underline underline-offset-[3px]"
              >
                {status === "paused" ? t.goOn : t.pause}
              </button>
            </div>
            <p className="mt-1 mb-[18px] text-sm text-dim">{sub.filter(Boolean).join(", ")}</p>
            {marks.map((at) => (
              <div key={at} className="-mx-[14px] flex min-h-[50px] items-center gap-4 border-t border-line px-[14px]">
                <Diamond />
                <span className="flex-1 font-medium">{t.marked}</span>
                <span className="text-sm tabular-nums text-brand">{mmss(at)}</span>
              </div>
            ))}
            {children && (
              // What is left over from earlier meetings is still English.
              <div dir="ltr" lang="en" className="mt-6 empty:hidden">
                {children}
              </div>
            )}
          </>
        }
        right={<LiveWords />}
      />
    </Screen>
  );
}
