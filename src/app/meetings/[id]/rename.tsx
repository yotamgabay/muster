"use client";
import { type FormEvent, useState, useTransition } from "react";
import { Button, inputClass } from "@/components/ui";
import { MEETING_KINDS, type MeetingKind } from "@/lib/types";
import { editMeeting } from "../actions";
import { KIND_LABEL } from "../shared";

/** A recording starts in a hurry, so its name and kind can come later. */
export function Rename({ meetingId, title, kind }: { meetingId: number; title: string; kind: MeetingKind }) {
  const [message, setMessage] = useState("");
  const [busy, start] = useTransition();
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    start(async () => {
      const r = await editMeeting(meetingId, f.get("title"), f.get("kind")).catch(() => null);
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
      <div className="w-44">
        <select name="kind" defaultValue={kind} aria-label="Kind of meeting" className={inputClass}>
          {MEETING_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" disabled={busy}>
        Save
      </Button>
      <p role="status" className="empty:hidden">
        {message}
      </p>
    </form>
  );
}
