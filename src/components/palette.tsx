"use client";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRecorder } from "@/app/meetings/recorder";
import { Dialog } from "@/components/dialog";
import { ShlomiNotes, useShlomi } from "@/components/monkey";
import { useDemo } from "@/components/shell-context";
import { useStrings } from "@/components/strings";
import { inputClass } from "@/components/ui";
import { ASK_EVENT } from "@/lib/ask-panel";
import { filterItems, type Item, isPaletteKey, moveIndex, paletteItems } from "@/lib/palette";
import { SAMPLE_EVENT, SAMPLE_HREF } from "@/lib/sample-link";
import type { Ticket } from "@/lib/tickets";

/**
 * The Ask Shlomi row in the sidebar and the Ctrl/Cmd+K dialog that jumps to any page, person or meeting, starts
 * something, or opens a ticket in Jira in a new tab. A search with no match is offered as a question for Ask Shlomi.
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
  const t = useStrings();
  const { id: recordingId, status } = useRecorder("status");
  const demo = useDemo();
  const box = useRef<HTMLButtonElement>(null);
  const { party } = useShlomi();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const base = useId();
  const items = useMemo(
    () => paletteItems(members, meetings, recordingId, tickets, demo, status),
    [members, meetings, recordingId, tickets, demo, status],
  );
  const shown = filterItems(items, query);
  // Nothing matched a typed question: the one option sends it to Ask Shlomi.
  const asked: Item = { id: "ask-typed", label: "Ask Shlomi", hint: "", href: "#ask" };
  const list = shown.length === 0 && query.trim() !== "" ? [asked] : shown;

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
    if (it.id === "ask" || it.id === "ask-typed") {
      // After the palette has closed, so the panel's own focus handling is not fought over.
      // A typed question goes along as the detail; Ask Shlomi starts empty.
      const detail = it.id === "ask-typed" ? query : "";
      window.setTimeout(() => window.dispatchEvent(new CustomEvent(ASK_EVENT, { detail })), 0);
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
    const next = moveIndex(index, e.key, list.length);
    if (next !== null) {
      e.preventDefault();
      setIndex(next);
    } else if (e.key === "Enter" && list[index]) {
      e.preventDefault();
      choose(list[index]);
    }
  };
  const active = list[index];

  return (
    <>
      <div className="relative">
        <button
          ref={box}
          type="button"
          onClick={show}
          className="flex h-11 w-full items-center gap-2 rounded-lg px-2 text-side-ink hover:bg-sel/55"
        >
          <img
            src="/shlomi/happy.webp"
            alt=""
            className={`size-[26px] shrink-0 rounded-md bg-white object-cover object-[50%_18%]${party ? " face-party" : ""}`}
          />
          <span className="min-w-0 flex-1 truncate text-start">{t.askShlomi}</span>
          <kbd className="rounded border border-side-dim/40 px-1.5 text-xs text-side-dim max-sm:hidden">Ctrl K</kbd>
        </button>
        <ShlomiNotes box={box} />
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Ask Shlomi" bare>
        <div
          data-ask-band
          className="-mx-4 -mt-4 rounded-t-[10px] bg-side px-4 py-3 text-side-ink sm:-mx-5 sm:-mt-5 sm:px-5"
        >
          <div className="pe-10">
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
              aria-label="Ask Shlomi"
              dir="auto"
              autoComplete="off"
              placeholder="Search or ask"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setIndex(0);
              }}
              onKeyDown={onKey}
              className={inputClass}
            />
          </div>
        </div>
        {list.length > 0 && (
          <div
            role="listbox"
            id={`${base}-list`}
            aria-label="Results"
            className="mt-3 max-h-[60dvh] overflow-y-auto overscroll-contain"
          >
            {list.map((it, i) => (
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
                className={`flex w-full cursor-pointer items-baseline justify-between gap-3 rounded-[10px] px-3 py-2 text-start ${i === index ? "bg-sel text-brand" : "hover:bg-sel/50"}`}
              >
                <bdi className="min-w-0 truncate font-medium">{it.label}</bdi>
                {it.hint && <bdi className="shrink-0 text-xs text-dim">{it.hint}</bdi>}
              </button>
            ))}
          </div>
        )}
      </Dialog>
    </>
  );
}
