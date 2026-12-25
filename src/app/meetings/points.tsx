"use client";
import { type FormEvent, useState, useTransition } from "react";
import { Button, inputClass } from "@/components/ui";
import type { PointKind } from "@/lib/types";
import { createPoint, type Result, removePoint, tickPoint } from "./actions";

export interface Row {
  id: number;
  text: string;
  /** Who it belongs to or where it comes from. */
  note: string;
  done: boolean;
  /** Where in the transcript it was said. A plain link, because the browser then opens the closed section by itself. */
  href: string | null;
}

function useRun() {
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const run = (job: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      try {
        const r = await job();
        setError(r.ok ? "" : r.message);
        if (r.ok) after?.();
      } catch {
        setError("Not saved. Is Muster still running?");
      }
    });
  const alert = error && (
    <p role="alert" className="mt-2 font-medium">
      {error}
    </p>
  );
  return { busy, run, alert };
}

/** Points with a tick box when they are something to do, and plain otherwise. */
export function Points({ rows, tick, remove }: { rows: Row[]; tick: boolean; remove: boolean }) {
  const { busy, run, alert } = useRun();
  return (
    <>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex items-start gap-3 py-2">
            {tick && (
              <input
                id={`point-${r.id}`}
                type="checkbox"
                checked={r.done}
                disabled={busy}
                onChange={(e) => run(() => tickPoint(r.id, e.target.checked))}
                className="mt-0.5 size-5 shrink-0 accent-ink"
              />
            )}
            <div className="min-w-0 flex-1">
              <label
                dir="auto"
                htmlFor={tick ? `point-${r.id}` : undefined}
                className={`block [overflow-wrap:anywhere] ${r.done ? "text-dim line-through" : ""}`}
              >
                {r.text}
              </label>
              {(r.note || r.href) && (
                <p className="text-sm text-dim">
                  {r.note}
                  {r.note && r.href && " · "}
                  {r.href && (
                    <a href={r.href} className="underline underline-offset-2">
                      In the transcript
                    </a>
                  )}
                </p>
              )}
            </div>
            {remove && (
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove: ${r.text}`}
                onClick={() => run(() => removePoint(r.id))}
                className="shrink-0 text-sm text-dim underline underline-offset-2"
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {alert}
    </>
  );
}

export function AddPoint({ meetingId, kind, label }: { meetingId: number; kind: PointKind; label: string }) {
  const [text, setText] = useState("");
  const { busy, run, alert } = useRun();
  const add = (e: FormEvent) => {
    e.preventDefault();
    run(
      () => createPoint(meetingId, kind, text),
      () => setText(""),
    );
  };
  return (
    <form onSubmit={add} className="mt-3">
      <div className="flex gap-2">
        <input
          aria-label={label}
          placeholder={label}
          dir="auto"
          value={text}
          maxLength={400}
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          className={inputClass}
        />
        <Button type="submit" disabled={busy || !text.trim()}>
          Add
        </Button>
      </div>
      {alert}
    </form>
  );
}
