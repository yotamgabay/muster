"use client";
import { type FormEvent, useLayoutEffect, useRef, useState, useTransition } from "react";
import { shown } from "@/app/meetings/shared";
import { useStrings } from "@/components/strings";
import { Button, inputClass } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import type { Mode } from "@/lib/db";
import type { Note } from "@/lib/types";
import { createNote, type Result, removeNote, tickNote } from "./actions";

function DeleteNote({ busy, label, onDelete }: { busy: boolean; label: string; onDelete: () => void }) {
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
      className="inline-flex min-h-11 items-center text-sm underline underline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    >
      {label}
    </button>
  );
}

export function Notes({ memberId, notes, mode }: { memberId: number; notes: Note[]; mode: Mode }) {
  const strings = useStrings();
  const t = strings.person;
  const locale = strings.today.fresh.locale;
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const run = (job: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      try {
        const r = await job();
        // The action answers with a code; the page's language gives the words.
        setError(r.ok ? "" : ((t.err as Record<string, string>)[r.message] ?? r.message));
        if (r.ok) after?.();
      } catch {
        setError(t.notes.saveFailed);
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
          {t.notes.label}
        </label>
        <input
          id="note"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1000}
          placeholder={t.notes.placeholder}
          autoComplete="off"
          className={inputClass}
        />
        <Button type="submit" kind="primary" disabled={busy || !text.trim()} className="min-h-11 shrink-0">
          {t.notes.add}
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-2 font-medium">
          {error}
        </p>
      )}
      {!notes.length && <p className="mt-2 text-dim">{t.notes.none}</p>}
      <ul className="mt-3 max-h-[60vh] divide-y divide-line overflow-y-auto">
        {notes.map((n) => (
          <li key={n.id} className="flex items-start gap-3 rounded-[10px] px-2 py-2 hover:bg-sel">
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
              dir="auto"
              className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${n.done ? "text-dim line-through" : ""}`}
            >
              {shown(n.text)}
            </label>
            <span className="whitespace-nowrap text-sm text-dim">{formatDay(n.day, undefined, locale)}</span>
            {n.done && (
              <DeleteNote busy={busy} label={t.notes.delete} onDelete={() => run(() => removeNote(n.id, mode))} />
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
