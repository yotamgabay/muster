"use client";
import { type FormEvent, useState, useTransition } from "react";
import { Button, inputClass } from "@/components/ui";
import { renameMeeting } from "../actions";

/** A recording starts in a hurry, so its name can come later. */
export function Rename({ meetingId, title }: { meetingId: number; title: string }) {
  const [message, setMessage] = useState("");
  const [busy, start] = useTransition();
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const words = String(new FormData(e.currentTarget).get("title"));
    start(async () => {
      const r = await renameMeeting(meetingId, words).catch(() => null);
      setMessage(r ? r.message : "Not saved. Is Muster still running?");
    });
  };
  return (
    <form onSubmit={save} className="flex max-w-xl flex-wrap items-center gap-2">
      <input
        name="title"
        dir="auto"
        defaultValue={title}
        maxLength={120}
        required
        autoComplete="off"
        aria-label="Name of the meeting"
        className={`${inputClass} min-w-0 flex-1`}
      />
      <Button type="submit" disabled={busy}>
        Save
      </Button>
      <p role="status" className="empty:hidden">
        {message}
      </p>
    </form>
  );
}
