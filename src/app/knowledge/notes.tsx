"use client";
import { useState, useTransition } from "react";
import { Dialog } from "@/components/dialog";
import type { Note } from "@/lib/knowledge/store";
import { removeNote } from "./actions";

/** Newest first, as given. Searching matches the topic and the text, ignoring case. */
export function Notes({ notes }: { notes: Note[] }) {
  const [query, setQuery] = useState("");
  const [gone, setGone] = useState<Set<number>>(new Set());
  const [asking, setAsking] = useState<Note | null>(null);
  const [pending, start] = useTransition();

  const q = query.trim().toLocaleLowerCase();
  const shown = notes.filter(
    (n) => !gone.has(n.id) && (!q || n.topic.toLocaleLowerCase().includes(q) || n.text.toLocaleLowerCase().includes(q)),
  );

  if (!notes.length)
    return (
      <div className="grid place-items-center rounded-[10px] border border-dashed border-line py-10 text-dim">
        <svg aria-hidden viewBox="0 0 24 24" className="size-8 fill-none stroke-current stroke-2">
          <path
            d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4zM5 17a3 3 0 0 1 3-3h11"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <input
        type="search"
        aria-label="Search notes"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="h-10 w-full max-w-md rounded-md border border-line bg-panel px-3 text-sm"
      />
      <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line bg-panel">
        {shown.map((n) => (
          <li key={n.id} className="flex items-start gap-3 p-3">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-semibold">{n.topic}</span>
                <time dateTime={n.day} className="text-dim tabular-nums">
                  {n.day}
                </time>
              </p>
              <p className="mt-1 break-words text-sm">{n.text}</p>
            </div>
            <button
              type="button"
              aria-label="Delete note"
              title="Delete note"
              onClick={() => setAsking(n)}
              className="grid size-9 shrink-0 place-items-center rounded-md text-dim hover:bg-sunk hover:text-ink"
            >
              <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2">
                <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="text-sm text-dim">Nothing matches.</p>}
      <Dialog open={!!asking} onClose={() => setAsking(null)} title="Delete this note?" variant="center">
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="h-9 rounded-md border border-line px-4 text-sm"
            onClick={() => setAsking(null)}
          >
            Keep
          </button>
          <button
            type="button"
            disabled={pending}
            className="h-9 rounded-md bg-ink px-4 text-sm text-panel disabled:opacity-50"
            onClick={() => {
              const id = asking?.id;
              if (id === undefined) return;
              setAsking(null);
              start(async () => {
                const { ok } = await removeNote(id);
                if (ok) setGone((g) => new Set(g).add(id));
              });
            }}
          >
            Delete
          </button>
        </div>
      </Dialog>
    </div>
  );
}
