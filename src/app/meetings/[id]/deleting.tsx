"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { type Result, removeMeeting, removeSound } from "../actions";
import { useRecorder } from "../recorder";

/** Asks once more: what is deleted cannot be brought back. */
function Ask({
  label,
  question,
  action,
  after,
}: {
  label: string;
  question: string;
  action: () => Promise<Result>;
  after?: () => void;
}) {
  const [asking, setAsking] = useState<boolean>();
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const remove = () =>
    start(async () => {
      try {
        const r = await action();
        if (r.ok) after?.();
        else setError(r.message);
      } catch {
        setError("Not deleted. Is Troop still running?");
      }
    });
  if (!asking)
    return (
      <Button
        autoFocus={asking === false}
        onClick={() => {
          setError("");
          setAsking(true);
        }}
      >
        {label}
      </Button>
    );
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2">
      <span>{error || question}</span>
      <Button
        aria-disabled={busy}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        onClick={() => {
          if (!busy) remove();
        }}
      >
        Delete
      </Button>
      <Button
        aria-disabled={busy}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        autoFocus
        onClick={() => {
          if (!busy) setAsking(false);
        }}
      >
        Keep
      </Button>
    </div>
  );
}

/** Focus the last button still in the delete row, so a removed question does not drop focus to the page. */
function focusLastDeleteButton() {
  [...document.querySelectorAll<HTMLButtonElement>("#delete-row button")].at(-1)?.focus();
}

export function Deleting({ meetingId, sound, from }: { meetingId: number; sound: boolean; from: Mode }) {
  const router = useRouter();
  const recorder = useRecorder("id");
  // Not while people are talking: finish the recording first.
  if (from === "live" && recorder.id === meetingId) return null;
  return (
    <section className="py-5 first:pt-0 last:pb-0">
      <h3 className="mb-3 font-medium">Delete</h3>
      <div id="delete-row" className="flex flex-wrap gap-2">
        {sound && (
          <Ask
            label="Delete the recording"
            question="Delete the recording and keep the text?"
            action={() => removeSound(meetingId, from)}
            after={focusLastDeleteButton}
          />
        )}
        <Ask
          label="Delete meeting"
          question="Delete the transcript and everything here?"
          action={() => removeMeeting(meetingId, from)}
          after={() => router.replace("/meetings")}
        />
      </div>
    </section>
  );
}
