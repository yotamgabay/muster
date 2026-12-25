"use client";
import { type FormEvent, type ReactNode, useState, useTransition } from "react";
import { Button, Panel } from "@/components/ui";
import type { Recording } from "@/lib/types";
import { type Result, startTranscript, stopTranscript } from "../actions";
import { Bar, Check } from "../bar";
import { PeopleSelect } from "../people-select";
import { pause, stop, useRecorder } from "../recorder";
import { length, stamp, timeLeft } from "../shared";
import { useProgress } from "../use-progress";

/** The last quarter of a minute, a bar for every piece of sound. */
const BARS = 60;
const height = (level: number) => Math.max(4, Math.min(100, Math.sqrt(level) * 100));

function Live() {
  const { status, seconds, saved, level, problem } = useRecorder();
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
      <h2 className="flex items-center gap-2 text-lg font-medium">
        <span
          aria-hidden
          className={`size-3 rounded-full ${status === "on" ? "animate-pulse bg-accent motion-reduce:animate-none" : "border-2 border-dim"}`}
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
        <p className="text-sm text-dim">You can use the rest of Muster meanwhile. Keep this tab open.</p>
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

/** What is done, what runs now with how long it still takes, and what comes next. */
function Working({ rec, onStop, busy }: { rec: Recording; onStop: () => void; busy: boolean }) {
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
  return (
    <div>
      <h2 className="mb-4 text-lg font-medium">Writing the transcript</h2>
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
                  className={`size-2 rounded-full ${i === at ? "animate-pulse bg-brand motion-reduce:animate-none" : "bg-line"}`}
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
        Next, you give each voice a name. You can close this page, but keep Muster and the computer awake.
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

export function Again({ rec, label }: { rec: Recording; label: string }) {
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const go = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const people = Number(new FormData(e.currentTarget).get("people"));
    start(async () => {
      const r: Result = await startTranscript(rec.meetingId, people).catch(() => ({
        ok: false,
        message: "That did not work. Is Muster still running?",
      }));
      setError(r.message);
    });
  };
  return (
    <form onSubmit={go}>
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

/** `children` show below a recording that is going on in this tab. */
export function RecordingPanel({ rec, seconds, children }: { rec: Recording; seconds: number; children?: ReactNode }) {
  const recorder = useRecorder();
  const [busy, start] = useTransition();
  const live = recorder.id === rec.meetingId;
  // Never while recording: when Muster does not answer, a refresh reloads the page and ends the recording.
  useProgress(rec.state === "working" && !live, 3000);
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
          onStop={() =>
            start(async () => {
              await stopTranscript(rec.meetingId).catch(() => null);
            })
          }
        />
      </Panel>
    );
  const early = rec.state === "recording";
  return (
    <Panel title={!seconds ? "Nothing was recorded" : rec.state === "failed" ? "No transcript yet" : "Recording saved"}>
      <p className="mb-4 max-w-[70ch]">
        {rec.state === "failed" && `${rec.message} `}
        {seconds > 0 && `${length(seconds)} saved on this computer. `}
        {early && seconds > 0 && "The recording ended early, but you can still use this part."}
        {!seconds && "Delete this meeting and start a new one."}
      </p>
      {seconds > 0 && <Again rec={rec} label={rec.state === "failed" ? "Try again" : "Write the transcript"} />}
    </Panel>
  );
}
