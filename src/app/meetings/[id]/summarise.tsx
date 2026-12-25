"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button, inputClass } from "@/components/ui";
import type { JobView } from "@/lib/meetings/store";
import { type Result, startSummary, stopSummary } from "../actions";

/** Looks for progress only while a summary is running and the page is in view. */
function useProgress(running: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => document.hidden || router.refresh(), 5000);
    return () => clearInterval(t);
  }, [running, router]);
}

export function Summarise({
  meetingId,
  job,
  models,
  preferred,
  again,
  unnamed,
}: {
  meetingId: number;
  job: JobView | null;
  /** null when Ollama is not running. */
  models: string[] | null;
  preferred: string;
  again: boolean;
  unnamed: boolean;
}) {
  const router = useRouter();
  const [model, setModel] = useState(models?.includes(preferred) ? preferred : (models?.[0] ?? ""));
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const running = job?.state === "running";
  useProgress(running);
  const run = (action: () => Promise<Result>) =>
    start(async () => {
      try {
        const r = await action();
        setError(r.message);
      } catch {
        setError("That did not work. Is Muster still running?");
      }
    });

  if (running)
    return (
      <div>
        <p role="status">
          {job.done < job.total ? `Reading part ${job.done + 1} of ${job.total}…` : "Writing the summary…"}
        </p>
        <progress value={job.done} max={job.total + 1} aria-label="Summary" className="my-3 h-2 w-full accent-brand" />
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy} onClick={() => run(() => stopSummary(meetingId))}>
            Stop
          </Button>
          <p className="text-sm text-dim">You can close this page. Keep Muster and the computer awake.</p>
        </div>
      </div>
    );

  if (!models?.length)
    return (
      <div className="max-w-[70ch] text-dim">
        <p>
          {models ? "Ollama has no model yet. " : "Muster can write a summary with a language model on this computer. "}
          {!models && (
            <>
              Install{" "}
              <a
                href="https://ollama.com/download"
                target="_blank"
                rel="noreferrer"
                className="text-ink underline underline-offset-2"
              >
                Ollama
              </a>
              , then run this once:
            </>
          )}
          {models && "Run this once:"}
        </p>
        <pre className="my-3 overflow-x-auto rounded-md bg-sunk px-3 py-2 text-ink">ollama pull gemma3:4b</pre>
        <Button disabled={busy} onClick={() => router.refresh()}>
          Check again
        </Button>
      </div>
    );

  const half = job && job.done > 0;
  return (
    <div>
      {job && (
        <p className="mb-3">
          {job.state === "stopped" ? "Muster was closed before the summary was finished." : job.message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {half && (
          <Button kind="primary" disabled={busy} onClick={() => run(() => startSummary(meetingId, model, false))}>
            Go on from part {Math.min(job.done + 1, job.total)}
          </Button>
        )}
        <Button
          kind={half || again ? "plain" : "primary"}
          disabled={busy}
          onClick={() => run(() => startSummary(meetingId, model, true))}
        >
          {half ? "Start over" : again ? "Write it again" : "Write the summary"}
        </Button>
        <select
          aria-label="Model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          className={`${inputClass} w-auto! max-w-full`}
        >
          {models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </div>
      <p className="mt-3 text-sm text-dim">
        {unnamed ? "Name the voices first, so tasks go to the right person. " : ""}
        {again
          ? "This replaces the points it wrote before. Ticked and added ones stay."
          : "A long meeting takes a while. It can run in the background."}
      </p>
      {error && (
        <p role="alert" className="mt-2 font-medium">
          {error}
        </p>
      )}
    </div>
  );
}
