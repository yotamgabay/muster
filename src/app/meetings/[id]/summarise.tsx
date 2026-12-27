"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, buttonClass, inputClass } from "@/components/ui";
import type { Offer } from "@/lib/meetings/models";
import type { JobView } from "@/lib/meetings/store";
import { type Result, stopSummary } from "../actions";
import { Bar } from "../bar";
import { useProgress } from "../use-progress";

const FAILED = "That did not work. Is Muster still running?";

export function Summarise({
  meetingId,
  job,
  offer: { models, problem },
  preferred,
  again,
  unnamed,
}: {
  meetingId: number;
  job: JobView | null;
  offer: Offer;
  preferred: string;
  again: boolean;
  unnamed: boolean;
}) {
  const router = useRouter();
  const [model, setModel] = useState((models.find((m) => m.id === preferred) ?? models[0])?.id ?? "");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [busy, start] = useTransition();
  const running = job?.state === "running";
  useProgress(running);
  const run = (action: () => Promise<Result>) =>
    start(async () => {
      try {
        const r = await action();
        setError(r.message);
      } catch {
        setError(FAILED);
      }
    });
  // A plain request, not a server action: a server action would hold up every save in the tab while LiteLLM is asked.
  const begin = async (fresh: boolean) => {
    setStarting(true);
    setError("");
    try {
      const res = await fetch("/api/summary", {
        method: "POST",
        body: JSON.stringify({ id: meetingId, model, fresh }),
      });
      const r = (await res.json()) as Result;
      setError(r.message);
      // The job is running now, so the page can skip the model list. After a failure a refresh would ask LiteLLM again.
      if (r.ok) router.refresh();
    } catch {
      setError(FAILED);
    } finally {
      setStarting(false);
    }
  };

  if (running)
    return (
      <div>
        <p role="status">
          {job.done < job.total
            ? `Reading the meeting, step ${job.done + 1} of ${job.total}…`
            : "Putting the summary together…"}
        </p>
        <Bar share={job.done / (job.total + 1)} label="Summary" />
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy} onClick={() => run(() => stopSummary(meetingId))}>
            Stop
          </Button>
          <p className="text-sm text-dim">You can close this page. Keep Muster and the computer awake.</p>
        </div>
      </div>
    );

  if (!models.length)
    return (
      <div>
        <p className="mb-3 max-w-[70ch] text-dim">
          {problem || "Connect your LiteLLM server first. The text goes there only when you ask for a summary."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/settings#llm" className={buttonClass.primary}>
            Open settings
          </Link>
          <Button disabled={busy} onClick={() => router.refresh()}>
            Check again
          </Button>
        </div>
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
          <Button kind="primary" disabled={busy || starting} onClick={() => begin(false)}>
            Go on
          </Button>
        )}
        <Button kind={half || again ? "plain" : "primary"} disabled={busy || starting} onClick={() => begin(true)}>
          {half ? "Start over" : again ? "Write it again" : "Write the summary"}
        </Button>
        <select
          aria-label="Model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          className={`${inputClass} w-auto! max-w-full`}
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      <p className="mt-3 text-sm text-dim">
        {unnamed ? "Tasks go to the right person when the voices have names. " : ""}
        {again
          ? "This replaces the points it wrote before. Ticked and added ones stay."
          : "The text goes to the model you choose. The recording stays here."}
      </p>
      {error && (
        <p role="alert" className="mt-2 font-medium">
          {error}
        </p>
      )}
    </div>
  );
}
