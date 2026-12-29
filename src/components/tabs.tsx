"use client";
import { useSearchParams } from "next/navigation";
import { type KeyboardEvent, type ReactNode, useRef } from "react";

/** The tab named in the URL, else the initial tab, else the first. Unknown names are skipped. */
export function pickTab(ids: string[], param: string | null, initial?: string): string {
  if (param !== null && ids.includes(param)) return param;
  return initial !== undefined && ids.includes(initial) ? initial : (ids[0] ?? "");
}

/** The tab an arrow, Home or End key moves to (wrapping at the ends), or null for any other key. */
export function nextTab(ids: string[], current: string, key: string): string | null {
  const i = ids.indexOf(current);
  const last = ids.length - 1;
  switch (key) {
    case "ArrowRight":
      return ids[i >= last ? 0 : i + 1] ?? null;
    case "ArrowLeft":
      return ids[i <= 0 ? last : i - 1] ?? null;
    case "Home":
      return ids[0] ?? null;
    case "End":
      return ids[last] ?? null;
    default:
      return null;
  }
}

/** Tabs whose choice lives in the URL (?tab=), so links and reloads keep it. Every panel stays mounted. */
export function Tabs({
  label,
  tabs,
  initial,
}: {
  label: string;
  tabs: { id: string; label: string; content: ReactNode }[];
  initial?: string;
}) {
  const params = useSearchParams();
  const ids = tabs.map((t) => t.id);
  const current = pickTab(ids, params.get("tab"), initial);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const choose = (id: string) => {
    const query = new URLSearchParams(window.location.search);
    query.set("tab", id);
    window.history.replaceState(null, "", `?${query}`);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    // In Hebrew the row runs right to left, so the arrow that moves forward is the left one.
    const flip = document.documentElement.dir === "rtl";
    const key = flip && e.key === "ArrowLeft" ? "ArrowRight" : flip && e.key === "ArrowRight" ? "ArrowLeft" : e.key;
    const next = nextTab(ids, current, key);
    if (next === null) return;
    e.preventDefault();
    choose(next);
    buttons.current.get(next)?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((t) => {
          const on = t.id === current;
          return (
            <button
              key={t.id}
              ref={(el) => {
                if (el) buttons.current.set(t.id, el);
                else buttons.current.delete(t.id);
              }}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={on}
              aria-controls={`panel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => choose(t.id)}
              onKeyDown={onKeyDown}
              className={`-outline-offset-2 min-h-11 shrink-0 border-b-[3px] px-3 ${on ? "border-brand font-semibold text-ink" : "border-transparent text-dim hover:text-ink"}`}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`panel-${t.id}`}
          aria-labelledby={`tab-${t.id}`}
          hidden={t.id !== current}
          className="pt-6"
        >
          {t.content}
        </div>
      ))}
    </div>
  );
}
