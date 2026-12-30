"use client";
import { type FormEvent, type ReactNode, useState, useTransition } from "react";
import { Button, Panel } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { Recording } from "@/lib/types";
import { type Result, startTranscript, stopTranscript } from "../actions";
import { Bar, Check } from "../bar";
import { PeopleSelect } from "../people-select";
import { useRecorder } from "../recorder";
import { dirOf, length, shown, stamp, timeLeft } from "../shared";
import { useProgress } from "../use-progress";
import { LiveRoom } from "./live";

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
            className="size-2 rounded-full bg-brand dark:animate-pulse dark:motion-reduce:animate-none"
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
  const { problem } = useRecorder("badge");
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
    return <Drafting draft={draft} share={share} label={label} problem={problem} busy={busy} onStop={onStop} />;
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
        <label htmlFor="people-again" className="ms-2 text-sm">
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

/** `children` show on the screen of a recording that is going on in this tab. */
export function RecordingPanel({
  title,
  day,
  today,
  rec,
  seconds,
  children,
  warn,
  kept,
  from,
  draft,
  people = [],
}: {
  /** The meeting's, for the live screen's header. */
  title: string;
  day: string;
  today: string;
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
  /** The live screen's people line: the team members, except the lead. */
  people?: string[];
}) {
  const recorder = useRecorder("id");
  const [busy, start] = useTransition();
  const live = recorder.id === rec.meetingId;
  if (live)
    return (
      <LiveRoom meetingId={rec.meetingId} title={title} day={day} today={today} people={people}>
        {children}
      </LiveRoom>
    );
  // What comes after the recording is not translated yet.
  if (rec.state === "working")
    return (
      <div dir="ltr" lang="en">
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
      </div>
    );
  const early = rec.state === "recording";
  const heading = !seconds
    ? "Nothing was recorded"
    : kept
      ? "The old transcript was kept"
      : rec.state === "failed"
        ? "No transcript yet"
        : "Recording saved";
  return (
    <div dir="ltr" lang="en">
      <Panel title={heading}>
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
    </div>
  );
}
