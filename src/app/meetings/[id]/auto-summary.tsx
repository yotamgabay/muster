"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Explain } from "@/components/explain";
import { useStrings } from "@/components/strings";
import type { Mode } from "@/lib/db";
import { clearSummaryAsk, type Result } from "../actions";

/** A shorter recording stopped early: there is nothing to sum up. */
export const TOO_SHORT = 38;

interface Asked {
  /** The lead pressed "Stop and summarize". */
  wanted: boolean;
  /** The transcript is there, and there is no summary yet and nothing writing one. */
  ready: boolean;
  seconds: number;
  /** The saved summary model, "" when none. */
  model: string;
}
/**
 * What to do about the request: start the summary, say why there is none, drop the request so that it does not
 * wait for a model saved later, or leave it to the offer on the page.
 */
export function summaryStep({ wanted, ready, seconds, model }: Asked): "start" | "short" | "drop" | "" {
  if (!wanted || !ready) return "";
  if (seconds < TOO_SHORT) return "short";
  return model ? "start" : "drop";
}

/** Takes the request up once, then asks as the "Write the summary" button does. Resolves with what went wrong. */
export async function startSummary(meetingId: number, model: string, from: Mode): Promise<Result> {
  // Cleared first, so that opening the page again never starts a second one.
  const cleared = await clearSummaryAsk(meetingId, from);
  if (!cleared.ok) return cleared;
  const res = await fetch("/api/summary", {
    method: "POST",
    body: JSON.stringify({ id: meetingId, model, fresh: true, from }),
  });
  return (await res.json()) as Result;
}

export function AutoSummary({ meetingId, from, ...asked }: Asked & { meetingId: number; from: Mode }) {
  const strings = useStrings();
  const t = strings.live;
  const router = useRouter();
  const step = summaryStep(asked);
  const [error, setError] = useState("");
  const [thrown, setThrown] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    // No model saved: the request is dropped, so that a model saved later does not start an old summary.
    if (step === "drop") {
      void clearSummaryAsk(meetingId, from).catch(() => null);
      return;
    }
    if (step !== "start" || started.current) return;
    started.current = true;
    startSummary(meetingId, asked.model, from)
      .then((r) => {
        setError(r.message);
        if (r.ok) router.refresh();
      })
      .catch(() => setThrown(true));
  }, [step, meetingId, asked.model, from, router]);
  if (step === "short") return <p className="mb-6 rounded-md bg-warn-soft px-3 py-2 font-medium">{t.tooShort}</p>;
  if (thrown)
    return (
      <p role="alert" className="mb-6 font-medium">
        {strings.requestFailed}
      </p>
    );
  if (!error) return null;
  // The reasons from the server are still English, as on the offer below.
  return (
    <div dir="ltr" lang="en" role="alert" className="mb-6 font-medium">
      <Explain text={error} />
    </div>
  );
}
