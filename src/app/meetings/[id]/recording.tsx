"use client";
import { type FormEvent, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import type { Recording } from "@/lib/types";
import { type Result, startTranscript, stopTranscript } from "../actions";
import { PeopleSelect } from "../people-select";
import { pause, stop, useRecorder } from "../recorder";
import { length, stamp } from "../shared";
import { useProgress } from "../use-progress";

function Live() {
  const { status, seconds, level, problem } = useRecorder();
  const quiet = status === "on" && seconds > 5 && level < 0.01;
  return (
    <div>
      <p className="text-4xl font-medium tabular-nums" role="timer">
        {stamp(seconds)}
      </p>
      <div aria-hidden className="my-4 h-2 overflow-hidden rounded-full bg-sunk">
        <div
          className="h-full rounded-full bg-brand transition-[width] duration-200 motion-reduce:transition-none"
          style={{ width: `${Math.min(100, Math.sqrt(level) * 100)}%` }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button kind="primary" disabled={status === "saving"} onClick={() => stop()}>
          {status === "saving" ? "Saving…" : "Finish"}
        </Button>
        <Button disabled={status === "saving"} onClick={() => pause(status === "on")}>
          {status === "paused" ? "Go on" : "Pause"}
        </Button>
        <p className="text-sm text-dim">You can use the rest of Muster meanwhile. Keep this tab open.</p>
      </div>
      <p role="status" className="mt-3 font-medium empty:hidden">
        {problem || (quiet ? "It is very quiet. Is this the right microphone?" : "")}
      </p>
    </div>
  );
}

const STAGE: Record<string, string> = {
  models: "Getting the speech models. This happens once.",
  words: "Writing down what was said…",
  voices: "Telling the voices apart…",
};

function Again({ rec, label }: { rec: Recording; label: string }) {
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

export function RecordingPanel({ rec, seconds }: { rec: Recording; seconds: number }) {
  const recorder = useRecorder();
  const [busy, start] = useTransition();
  const live = recorder.id === rec.meetingId;
  // Never while recording: when Muster does not answer, a refresh reloads the page and ends the recording.
  useProgress(rec.state === "working" && !live, 3000);
  if (live) return <Live />;
  if (rec.state === "working")
    return (
      <div>
        <p role="status">{STAGE[rec.stage] ?? "Starting…"}</p>
        <progress value={rec.share} max={1} aria-label="Transcript" className="my-3 h-2 w-full accent-brand" />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={busy}
            onClick={() =>
              start(async () => {
                await stopTranscript(rec.meetingId).catch(() => null);
              })
            }
          >
            Stop
          </Button>
          <p className="text-sm text-dim">You can close this page. Keep Muster and the computer awake.</p>
        </div>
      </div>
    );
  if (rec.state === "done")
    return (
      <>
        <p className="mb-3 max-w-[70ch] text-dim">
          Use this when voices are mixed up. It replaces the transcript, its names and what was written from it.
        </p>
        <Again rec={rec} label="Transcribe again" />
      </>
    );
  return (
    <>
      <p className="mb-3">
        {rec.state === "failed"
          ? rec.message
          : seconds
            ? `${length(seconds)} saved. ${rec.state === "recording" ? "The recording ended early, but you can still use this part." : ""}`
            : "Nothing was recorded."}
      </p>
      {seconds > 0 && <Again rec={rec} label={rec.state === "failed" ? "Try again" : "Write the transcript"} />}
    </>
  );
}
