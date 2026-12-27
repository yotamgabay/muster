"use client";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { useRecorder } from "@/app/meetings/recorder";
import { Dialog } from "@/components/dialog";
import { useDemo } from "@/components/shell-context";
import { inputClass } from "@/components/ui";
import { ASK_EVENT } from "@/lib/ask-panel";
import { filterItems, type Item, isPaletteKey, moveIndex, paletteItems } from "@/lib/palette";
import { SAMPLE_EVENT, SAMPLE_HREF } from "@/lib/sample-link";
import type { Ticket } from "@/lib/tickets";

/**
 * The sidebar button and the Ctrl/Cmd+K dialog that jumps to any page, person or meeting, starts something,
 * or opens a ticket in Jira in a new tab.
 */
export function Palette({
  members,
  meetings,
  tickets,
}: {
  members: { id: number; name: string; role: string; active: boolean }[];
  meetings: { id: number; title: string; day: string }[];
  tickets: Ticket[];
}) {
  const router = useRouter();
  const { id: recordingId, status } = useRecorder();
  const demo = useDemo();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const base = useId();
  const saving = status === "saving";
  const items = useMemo(
    () => paletteItems(members, meetings, recordingId, tickets, demo, saving),
    [members, meetings, recordingId, tickets, demo, saving],
  );
  const shown = filterItems(items, query);

  // Every open starts with an empty search and the first item highlighted.
  const show = () => {
    setQuery("");
    setIndex(0);
    setOpen(true);
  };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!isPaletteKey(e)) return;
      e.preventDefault();
      if (open) setOpen(false);
      else {
        setQuery("");
        setIndex(0);
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => {
    document.getElementById(`${base}-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [index, base]);

  const choose = (it: Item) => {
    setOpen(false);
    if (it.id === "ask") {
      // After the palette has closed, so the panel's own focus handling is not fought over.
      window.setTimeout(() => window.dispatchEvent(new Event(ASK_EVENT)), 0);
      return;
    }
    if (it.href === SAMPLE_HREF) {
      window.dispatchEvent(new Event(SAMPLE_EVENT));
      return;
    }
    if (it.external) {
      window.open(it.href, "_blank", "noopener,noreferrer");
      return;
    }
    // A new recording gets a fresh stamp each time, so the form focuses Record again.
    router.push(it.id === "new" ? `/meetings?new=${Date.now()}` : it.href);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const next = moveIndex(index, e.key, shown.length);
    if (next !== null) {
      e.preventDefault();
      setIndex(next);
    } else if (e.key === "Enter" && shown[index]) {
      e.preventDefault();
      choose(shown[index]);
    }
  };
  const active = shown[index];

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="flex min-h-9 w-full items-center gap-2 rounded-lg bg-side-raised px-3 text-side-dim hover:text-side-ink"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0 fill-none stroke-current stroke-2">
          <path d="M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15ZM21 21l-4.4-4.4" strokeLinecap="round" />
        </svg>
        <span className="min-w-0 flex-1 truncate text-left">Find or do…</span>
        <kbd className="rounded border border-side-dim/40 px-1.5 text-xs">Ctrl K</kbd>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Find or do">
        <input
          ref={(el) => {
            // The dialog focuses the first element with autofocus when it opens.
            el?.setAttribute("autofocus", "");
          }}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={`${base}-list`}
          aria-activedescendant={active ? `${base}-${index}` : undefined}
          aria-label="Find or do"
          dir="auto"
          autoComplete="off"
          placeholder="Search pages, people, meetings, tickets"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={onKey}
          className={inputClass}
        />
        {shown.length > 0 ? (
          <div
            role="listbox"
            id={`${base}-list`}
            aria-label="Results"
            className="mt-3 max-h-[60dvh] overflow-y-auto overscroll-contain"
          >
            {shown.map((it, i) => (
              // Focus stays in the search field (aria-activedescendant), so the options are not tab stops.
              <button
                type="button"
                key={it.id}
                id={`${base}-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={i === index}
                onClick={() => choose(it)}
                onMouseMove={() => setIndex(i)}
                className={`flex w-full cursor-pointer items-baseline justify-between gap-3 rounded-md px-3 py-2 text-left ${i === index ? "bg-sunk text-brand" : ""}`}
              >
                <bdi className="min-w-0 truncate font-medium">{it.label}</bdi>
                {it.hint && <bdi className="shrink-0 text-xs text-dim">{it.hint}</bdi>}
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-3 px-3 py-2 text-dim">Nothing found</p>
        )}
      </Dialog>
    </>
  );
}
