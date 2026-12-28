"use client";
import { type FormEvent, Fragment, type ReactNode, useState, useTransition } from "react";
import { Button, Panel } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { Recording } from "@/lib/types";
import { type Result, startTranscript, stopTranscript } from "../actions";
import { Bar, Check } from "../bar";
import { PeopleSelect } from "../people-select";
import { pause, stop, useRecorder } from "../recorder";
import { dirOf, length, shown, stamp, timeLeft } from "../shared";
import { useProgress } from "../use-progress";

/** The last quarter of a minute, a bar for every piece of sound. */
const BARS = 60;
const height = (level: number) => Math.max(4, Math.min(100, Math.sqrt(level) * 100));

/** How many words left the front of the line. The last word may still have been growing. */
function movedBy(before: string[], after: string[]): number {
  const at = before.findIndex((_, i) => before.slice(i, -1).every((w, j) => w === after[j]));
  return at < 0 ? before.length : at;
}

/** The last words said, so that the lead sees at a glance whether the microphone picks the room up. */
function Heard({ words, on }: { words: string[]; on: boolean }) {
  const [hidden, setHidden] = useState(false);
  // Words are numbered as they come, so that only a new one fades in while the older ones move along.
  const [seen, setSeen] = useState({ words, first: 0 });
  if (seen.words.join(" ") !== words.join(" ")) {
    setSeen({ words, first: seen.first + movedBy(seen.words, words) });
  }
  // The whole line at once, so that the marks see the words on both sides of a stop.
  const drawn = shown(words.join(" ")).split(" ");
  return (
    <section aria-label="Words heard" className="w-full max-w-xl rounded-xl bg-sunk px-4 py-3">
      <div className="mb-1 flex items-center justify-between gap-2 text-sm text-dim">
        <h3>What Troop hears</h3>
        <button type="button" className="rounded underline underline-offset-2" onClick={() => setHidden(!hidden)}>
          {hidden ? "Show words" : "Hide words"}
        </button>
      </div>
      {!hidden && (
        // Two lines, whether full or empty, so that nothing below jumps.
        <p
          dir={words.length ? dirOf(words.join(" ")) : "ltr"}
          className="flex h-16 flex-col justify-end overflow-hidden text-xl leading-8"
        >
          {words.length ? (
            <span>
              {drawn.map((w, i) => {
                const age = words.length - 1 - i;
                const shade = !on || age > 8 ? "text-dim" : age > 0 ? "text-ink" : "font-medium text-brand";
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: counted from the first word ever shown
                  <Fragment key={seen.first + i}>
                    <span className={`heard ${shade}`}>{w}</span>{" "}
                  </Fragment>
                );
              })}
            </span>
          ) : (
            <span className="self-center text-base text-dim">
              Words show up here a few seconds after someone talks.
            </span>
          )}
        </p>
      )}
    </section>
  );
}

function Live() {
  const { status, seconds, saved, level, words, problem } = useRecorder();
  const [heard, setHeard] = useState<number[]>([]);
  // One reading per piece: `seconds` grows with each of them, also when the level stays the same.
  const [last, setLast] = useState(seconds);
  if (seconds !== last) {
    setLast(seconds);
    setHeard([...heard, level].slice(-BARS));
  }
  // A short silence is somebody thinking; a quarter of a minute may be the wrong microphone.
  const quiet = status === "on" && heard.length === BARS && Math.max(...heard) < 0.01;
  const trouble = problem || (quiet ? "It is very quiet. Is this the right microphone?" : "");
  return (
    <div className="grid justify-items-center gap-5 py-4 text-center sm:py-8">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <span
          aria-hidden
          className={`size-3 rounded-full ${status === "on" ? "bg-accent dark:animate-pulse dark:motion-reduce:animate-none" : "border-2 border-dim"}`}
        />
        {status === "paused" ? "Paused" : status === "saving" ? "Saving the last seconds" : "Recording"}
      </h2>
      <p className="text-6xl font-medium leading-none tracking-tight tabular-nums sm:text-7xl" role="timer">
        {stamp(seconds)}
      </p>
      <div aria-hidden className="flex h-14 w-full max-w-md items-center gap-0.5 motion-reduce:hidden">
        {Array.from({ length: BARS }, (_, i) => heard[i - BARS + heard.length] ?? 0).map((l, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place
            key={i}
            className={`flex-1 rounded-full ${status === "on" ? "bg-brand" : "bg-line"}`}
            style={{ height: `${height(l)}%` }}
          />
        ))}
      </div>
      {/* The same without anything that moves. */}
      <p className="hidden motion-reduce:block">
        {status !== "on" ? "Not listening" : heard.slice(-12).some((l) => l >= 0.01) ? "Sound is coming in" : "Quiet"}
      </p>
      {words && <Heard words={words} on={status === "on"} />}
      <div className="flex flex-wrap justify-center gap-3">
        <Button kind="primary" className="min-w-32" disabled={status === "saving"} onClick={() => stop()}>
          {status === "saving" ? "Saving…" : "Finish"}
        </Button>
        <Button className="min-w-32" disabled={status === "saving"} onClick={() => pause(status === "on")}>
          {status === "paused" ? "Go on" : "Pause"}
        </Button>
      </div>
      <div className="grid gap-1">
        {saved > 0 && (
          <p className="flex items-center justify-center gap-2">
            {!problem && <Check />}
            <span>
              Saved on this computer up to <span className="tabular-nums">{stamp(saved)}</span>
            </span>
          </p>
        )}
        <p className="text-sm text-dim">You can use the rest of Troop meanwhile. Keep this tab open.</p>
      </div>
      <p role="status" className="rounded-md bg-warn-soft px-3 py-2 font-medium empty:hidden">
        {trouble}
      </p>
    </div>
  );
}

const STEPS = [
  { stage: "words", now: "Writing down what was said" },
  { stage: "voices", now: "Telling the voices apart" },
];

/** A line of the words before the names: when it was said, and its text. */
type Draft = { at: number; text: string };

/** The words before the names: shown at once, with a mark where each name goes until the names come. */
function Drafting({
  draft,
  share,
  label,
  problem,
  busy,
  onStop,
}: {
  draft: Draft[];
  share: number;
  label: string;
  problem: string;
  busy: boolean;
  onStop: () => void;
}) {
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Transcript</h2>
        <p role="status" className="flex items-center gap-2 rounded-full bg-sunk px-3 py-1 text-sm">
          <span
            aria-hidden
            className="size-2 rounded-full bg-brand dark:animate-pulse motion-reduce:animate-none"
          />
          Names are still being worked out
        </p>
      </div>
      {problem && <p className="mb-3 rounded-md bg-warn-soft px-3 py-2 font-medium">{problem}</p>}
      <Bar share={share} label={label} />
      <ol dir={dirOf(draft.map((d) => d.text).join(" "))} className="my-4 grid max-h-[55vh] gap-3 overflow-y-auto">
        {draft.map((d, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: the draft is replaced as a whole, in order
            key={i}
            className="grid gap-1 [contain-intrinsic-size:auto_3rem] [content-visibility:auto]"
          >
            <span className="flex items-center gap-2 text-sm tabular-nums text-dim">
              {stamp(d.at)}
              <span aria-hidden className="h-2.5 w-16 rounded-full bg-line" />
            </span>
            <bdi dir={dirOf(d.text)} className="max-w-[72ch] [overflow-wrap:anywhere]">
              {shown(d.text)}
            </bdi>
          </li>
        ))}
      </ol>
      <Button disabled={busy} onClick={onStop}>
        Stop
      </Button>
    </div>
  );
}

/** What is done, what runs now with how long it still takes, and what comes next. */
function Working({ rec, onStop, busy, draft }: { rec: Recording; onStop: () => void; busy: boolean; draft?: Draft[] }) {
  const { problem } = useRecorder();
  const { stage, share } = rec;
  const [seen, setSeen] = useState({ stage, first: { at: Date.now(), share }, now: { at: Date.now(), share } });
  if (seen.stage !== stage || seen.now.share !== share) {
    const now = { at: Date.now(), share };
    setSeen({ stage, first: seen.stage === stage ? seen.first : now, now });
  }
  const left = timeLeft(seen.first, seen.now);
  const steps = rec.people === 1 ? STEPS.slice(0, 1) : STEPS;
  const at = steps.findIndex((s) => s.stage === stage);
  // Only the first time is there something to download, and then the share moves.
  const loading = stage === "models" && share > 0;
  const label = loading ? "Getting the speech models. This happens once." : (steps[at]?.now ?? "Starting…");
  if (draft?.length)
    return (
      <Drafting draft={draft} share={share} label={label} problem={problem} busy={busy} onStop={onStop} />
    );
  return (
    <div>
      <h2 className="mb-4 text-lg font-bold">Writing the transcript</h2>
      {problem && <p className="mb-3 rounded-md bg-warn-soft px-3 py-2 font-medium">{problem}</p>}
      {at < 0 && <p className="mb-2 font-medium">{label}</p>}
      <ol className="grid gap-1.5">
        {steps.map((s, i) => (
          <li
            key={s.stage}
            aria-current={i === at ? "step" : undefined}
            className={`flex items-center gap-2 ${i === at ? "font-medium" : "text-dim"}`}
          >
            <span aria-hidden className="grid size-5 place-items-center">
              {i < at ? (
                <Check />
              ) : (
                <span
                  className={`size-2 rounded-full ${i === at ? "bg-brand dark:animate-pulse dark:motion-reduce:animate-none" : "bg-line"}`}
                />
              )}
            </span>
            {s.now}
            {i < at && <span className="sr-only">, done</span>}
            {i === at && share > 0 && (
              <span className="font-normal tabular-nums text-dim">{Math.round(share * 100)}%</span>
            )}
          </li>
        ))}
      </ol>
      <Bar share={share} label={label} />
      <p className="mb-4 text-sm text-dim">
        {left !== null && `About ${length(left)} left for this step. `}
        Next, you give each voice a name. You can close this page, but keep Troop and the computer awake.
      </p>
      <p role="status" className="sr-only">
        {label}
      </p>
      <Button disabled={busy} onClick={onStop}>
        Stop
      </Button>
    </div>
  );
}

export function Again({ rec, label, warn, from }: { rec: Recording; label: string; warn?: string; from: Mode }) {
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const go = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const people = Number(new FormData(e.currentTarget).get("people"));
    start(async () => {
      const r: Result = await startTranscript(rec.meetingId, people, from).catch(() => ({
        ok: false,
        message: "That did not work. Is Troop still running?",
      }));
      setError(r.message);
    });
  };
  return (
    <form onSubmit={go}>
      {warn && <p className="mb-3 max-w-[70ch] rounded-md bg-warn-soft px-3 py-2">{warn}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" kind={rec.state === "done" ? "plain" : "primary"} disabled={busy}>
          {label}
        </Button>
        <label htmlFor="people-again" className="ml-2 text-sm">
          People talking
        </label>
        <div className="w-32">
          <PeopleSelect id="people-again" value={rec.people} />
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2 font-medium">
          {error}
        </p>
      )}
    </form>
  );
}

/** Only while a transcript is written in another tab or process: it looks for progress, and the router is needed for that alone. */
function Looking() {
  // Never while recording: when Troop does not answer, a refresh reloads the page and ends the recording.
  // Once a second, so that the words and then the names show up promptly.
  useProgress(true, 1000);
  return null;
}

/** `children` show below a recording that is going on in this tab. */
export function RecordingPanel({
  rec,
  seconds,
  children,
  warn,
  kept,
  from,
  draft,
}: {
  rec: Recording;
  seconds: number;
  children?: ReactNode;
  warn?: string;
  /** The last transcribing failed, but the transcript from before is still there. */
  kept?: boolean;
  /** The data the page was drawn from. */
  from: Mode;
  /** The words before the names, while the names are worked out. */
  draft?: Draft[];
}) {
  const recorder = useRecorder();
  const [busy, start] = useTransition();
  const live = recorder.id === rec.meetingId;
  if (live)
    return (
      <>
        <Panel>
          <Live />
        </Panel>
        {children}
      </>
    );
  if (rec.state === "working")
    return (
      <Panel>
        <Working
          rec={rec}
          busy={busy}
          draft={draft}
          onStop={() =>
            start(async () => {
              await stopTranscript(rec.meetingId, from).catch(() => null);
            })
          }
        />
        <Looking />
      </Panel>
    );
  const early = rec.state === "recording";
  const title = !seconds
    ? "Nothing was recorded"
    : kept
      ? "The old transcript was kept"
      : rec.state === "failed"
        ? "No transcript yet"
        : "Recording saved";
  return (
    <Panel title={title}>
      <p className="mb-4 max-w-[70ch]">
        {rec.state === "failed" && `${rec.message} `}
        {seconds > 0 && `${length(seconds)} saved on this computer. `}
        {early && seconds > 0 && "The recording ended early, but you can still use this part."}
        {!seconds && "Delete this meeting and start a new one."}
      </p>
      {seconds > 0 && (
        <Again
          rec={rec}
          warn={warn}
          from={from}
          label={rec.state === "failed" ? "Try again" : "Write the transcript"}
        />
      )}
    </Panel>
  );
}
