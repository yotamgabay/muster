"use client";
import { type FormEvent, useState, useTransition } from "react";
import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { MEETING_KINDS, type MeetingKind } from "@/lib/types";
import { editMeeting } from "../actions";
import { KIND_LABEL } from "../shared";

/** A recording starts in a hurry, so its name and kind can come later. */
export function Rename({
  meetingId,
  title,
  kind,
  withId,
  members,
  from,
}: {
  meetingId: number;
  title: string;
  kind: MeetingKind;
  /** The team member a 1:1 is with, or null. */
  withId: number | null;
  /** Who a 1:1 can be with: the active members, and the current person even when inactive. */
  members: { id: number; name: string }[];
  from: Mode;
}) {
  const [message, setMessage] = useState("");
  const [picked, setPicked] = useState<string>(kind);
  const [busy, start] = useTransition();
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const who = Number(f.get("with")) || null;
    start(async () => {
      const r = await editMeeting(meetingId, f.get("title"), f.get("kind"), from, who).catch(() => null);
      setMessage(r ? r.message : "Not saved. Is Troop still running?");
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
        className={`${inputClass} min-w-[12rem] flex-1`}
      />
      <div className="w-44">
        <select
          name="kind"
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
          aria-label="Kind of meeting"
          className={inputClass}
        >
          {MEETING_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </div>
      {picked === "oneonone" && (
        <div className="w-44">
          <select name="with" defaultValue={withId ?? ""} aria-label="Who the 1:1 is with" className={inputClass}>
            <option value="">Choose</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <Button type="submit" disabled={busy}>
        Save
      </Button>
      <p role="status" className="empty:hidden">
        {message}
      </p>
    </form>
  );
}
