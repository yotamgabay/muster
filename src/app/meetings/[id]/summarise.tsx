"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Explain } from "@/components/explain";
import { Button, buttonClass, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { Offer } from "@/lib/meetings/models";
import type { JobView } from "@/lib/meetings/store";
import { type Result, stopSummary } from "../actions";
import { Bar } from "../bar";
import { useProgress } from "../use-progress";

const FAILED = "That did not work. Is Muster still running?";

/**
 * Asks the browser, not the page, for the model list, so opening a meeting does not wait for LiteLLM. The models in Ollama come
 * from a request of their own and are shown first, so a LiteLLM that never answers does not hide them. An empty local reply is
 * shown as "none found" only while LiteLLM is still to answer. A reply counts only while
 * no later check or effect has started. Not asked while a job runs or the transcript is written.
 */
function fetchOffer(round: { current: number }, show: (o: Offer) => void) {
  const mine = ++round.current;
  const latest = () => round.current === mine;
  let full = false;
  fetch("/api/models?local=1")
    .then((res) => res.json() as Promise<Offer & { more?: boolean }>)
    .then((o) => {
      if (full || !latest()) return;
      if (o.models.length) show(o);
      else if (o.more) show({ models: [], problem: "", waiting: true });
    })
    .catch(() => {});
  fetch("/api/models")
    .then((res) => res.json() as Promise<Offer>)
    .catch((): Offer => ({ models: [], problem: FAILED }))
    .then((o) => {
      if (!latest()) return;
      full = true;
      show(o);
    });
}

export function SummaryOffer({
  ask,
  ...props
}: Omit<Parameters<typeof Summarise>[0], "offer" | "onCheck"> & { ask: boolean }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const round = useRef(0);
  useEffect(() => {
    if (!ask) return;
    fetchOffer(round, setOffer);
    return () => {
      round.current++;
    };
  }, [ask]);
  const check = () => {
    setOffer(null);
    fetchOffer(round, setOffer);
  };
  // Not asked (no transcript): show the no-model message, not a wait for a list that never comes.
  return <Summarise {...props} offer={ask ? offer : { models: [], problem: "" }} onCheck={check} />;
}

export function Summarise({
  meetingId,
  job,
  offer,
  onCheck,
  preferred,
  again,
  unnamed,
  unchecked,
  from,
}: {
  meetingId: number;
  job: JobView | null;
  /** null while the model list is being fetched. */
  offer: Offer | null;
  onCheck: () => void;
  preferred: string;
  again: boolean;
  unnamed: boolean;
  /** Some suggested names have not been checked yet. */
  unchecked?: boolean;
  /** The data the page was drawn from. */
  from: Mode;
}) {
  const models = offer?.models ?? [];
  // Only the user's pick is kept. Until they pick, the preferred model, else the first one offered.
  const [pick, setPick] = useState("");
  const model = (models.find((m) => m.id === pick) ?? models.find((m) => m.id === preferred) ?? models[0])?.id ?? "";
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [busy, start] = useTransition();
  const router = useRouter();
  const running = job?.state === "running";
  const said = job && (job.state === "stopped" ? "Muster was closed before the summary was finished." : job.message);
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
        body: JSON.stringify({ id: meetingId, model, fresh, from }),
      });
      const r = (await res.json()) as Result;
      setError(r.message);
      // A refresh no longer asks LiteLLM for models, so it is safe once the job is running.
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
          <Button disabled={busy} onClick={() => run(() => stopSummary(meetingId, from))}>
            Stop
          </Button>
          <p className="text-sm text-dim">You can close this page. Keep Muster and the computer awake.</p>
        </div>
      </div>
    );

  if (!offer)
    return (
      <div>
        {said && (
          <div className="mb-3 max-w-[70ch]">
            <Explain text={said} />
          </div>
        )}
        <p className="text-dim">Looking for models…</p>
      </div>
    );

  if (offer.waiting)
    return (
      <div>
        {said && (
          <div className="mb-3 max-w-[70ch]">
            <Explain text={said} />
          </div>
        )}
        <p role="status" className="max-w-[70ch] text-dim">
          No model found on this computer. Still waiting for LiteLLM…
        </p>
      </div>
    );

  if (!models.length)
    return (
      <div>
        {said && (
          <div className="mb-3 max-w-[70ch]">
            <Explain text={said} />
          </div>
        )}
        <div className="mb-3 max-w-[70ch] text-dim">
          <Explain
            text={
              offer.problem || "Connect your LiteLLM server first. The text goes there only when you ask for a summary."
            }
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/settings#llm" className={buttonClass.primary}>
            Open settings
          </Link>
          <Button disabled={busy} onClick={onCheck}>
            Check again
          </Button>
        </div>
      </div>
    );

  const half = job && job.done > 0;
  return (
    <div>
      {said && (
        <div className="mb-3 max-w-[70ch]">
          <Explain text={said} />
        </div>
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
          onChange={(e) => setPick(e.target.value)}
          className={`${inputClass} w-auto! max-w-full`}
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      {unchecked && (
        <p className="mt-2 w-fit rounded-md bg-warn-soft px-2 py-0.5 text-sm">
          Some suggested names are not checked yet
        </p>
      )}
      {offer.problem && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="max-w-[70ch] text-dim">
            {/* Called, not rendered: it keeps no state, and the sentence stays part of this page's own tree. */}
            {Explain({ text: offer.problem })}
          </div>
          <Button disabled={busy || starting} onClick={onCheck}>
            Check again
          </Button>
        </div>
      )}
      <p className="mt-3 text-sm text-dim">
        {unnamed ? "Tasks go to the right person when the voices have names. " : ""}
        {again
          ? "This replaces the points it wrote before. Ticked and added ones stay."
          : "The text goes to the model you choose. The recording stays here."}
      </p>
      {error && (
        <div role="alert" className="mt-2 font-medium">
          <Explain text={error} />
        </div>
      )}
    </div>
  );
}
