"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { removeMeeting } from "../actions";

/** Asks once more: the transcript cannot be brought back. */
export function DeleteButton({ meetingId }: { meetingId: number }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const remove = () =>
    start(async () => {
      try {
        const r = await removeMeeting(meetingId);
        if (r.ok) router.replace("/meetings");
        else setError(r.message);
      } catch {
        setError("Not deleted. Is Muster still running?");
      }
    });
  if (!asking) return <Button onClick={() => setAsking(true)}>Delete meeting</Button>;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2">
      <span>{error || "Delete the transcript and everything here?"}</span>
      <Button disabled={busy} onClick={remove}>
        Delete
      </Button>
      <Button disabled={busy} onClick={() => setAsking(false)}>
        Keep
      </Button>
    </div>
  );
}
