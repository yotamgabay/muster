"use client";
import { type FormEvent, useLayoutEffect, useRef, useState, useTransition } from "react";
import { shown } from "@/app/meetings/shared";
import { Button, inputClass } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import type { Mode } from "@/lib/db";
import type { Note } from "@/lib/types";
import { createNote, type Result, removeNote, tickNote } from "./actions";

function DeleteNote({ busy, onDelete }: { busy: boolean; onDelete: () => void }) {
  // Where focus goes once the row is gone: the next row's tick box, then the previous one's, then the New note field.
  const next = useRef<(HTMLElement | null | undefined)[]>([]);
  useLayoutEffect(
    () => () => {
      if (!next.current.some(Boolean)) return;
      // The commit that drops the row also enables the tick boxes beside it, so focus waits until it is done.
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        next.current.find((el) => el?.isConnected)?.focus();
      });
    },
    [],
  );
  return (
    <button
      type="button"
      aria-disabled={busy}
      onClick={(e) => {
        if (busy) return;
        const row = e.currentTarget.closest("li");
        next.current = [
          row?.nextElementSibling?.querySelector<HTMLElement>("input"),
          row?.previousElementSibling?.querySelector<HTMLElement>("input"),
          document.getElementById("note"),
        ];
        onDelete();
      }}
      onBlur={(e) => {
        // A switch to another window blurs too, but leaves the button as the active element.
        if (document.activeElement !== e.currentTarget) next.current = [];
      }}
      className="text-sm underline underline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    >
      Delete
    </button>
  );
}

export function Notes({ memberId, notes, mode }: { memberId: number; notes: Note[]; mode: Mode }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const run = (job: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      try {
        const r = await job();
        setError(r.ok ? "" : r.message);
        if (r.ok) after?.();
      } catch {
        setError("Not saved. Is Troop still running?");
      }
    });
  const add = (e: FormEvent) => {
    e.preventDefault();
    run(
      () => createNote(memberId, text, mode),
      () => setText(""),
    );
  };
  return (
    <>
      <form onSubmit={add} className="flex gap-2">
        <label htmlFor="note" className="sr-only">
          New note
        </label>
        <input
          id="note"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1000}
          placeholder="Add something to talk about"
          autoComplete="off"
          className={inputClass}
        />
        <Button type="submit" kind="primary" disabled={busy || !text.trim()}>
          Add
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-2 font-medium">
          {error}
        </p>
      )}
      <ul className="mt-3 divide-y divide-line">
        {notes.map((n) => (
          <li key={n.id} className="flex items-start gap-3 py-2">
            <input
              id={`note-${n.id}`}
              type="checkbox"
              checked={n.done}
              disabled={busy}
              onChange={(e) => run(() => tickNote(n.id, e.target.checked, mode))}
              className="mt-0.5 size-5 shrink-0 accent-ink"
            />
            <label
              htmlFor={`note-${n.id}`}
              className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${n.done ? "text-dim line-through" : ""}`}
            >
              {shown(n.text)}
            </label>
            <span className="whitespace-nowrap text-sm text-dim">{formatDay(n.day)}</span>
            {n.done && <DeleteNote busy={busy} onDelete={() => run(() => removeNote(n.id, mode))} />}
          </li>
        ))}
      </ul>
    </>
  );
}
