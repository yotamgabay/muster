"use client";
import { useSearchParams } from "next/navigation";
import { Fragment, type ReactNode, useEffect, useState } from "react";

export interface SettingsItem {
  id: string;
  title: string;
  /** Connections only. An item with no status sits below the divider. */
  status?: string;
  warn?: boolean;
  content: ReactNode;
}

/** The items a hash in an old link stands for. */
const HASHES: Record<string, string> = { llm: "llm", google: "google", brain: "brain", historyDays: "workflow" };
/** The items the old tab names stand for. */
const TABS: Record<string, string> = { connections: "jira", meetings: "meetings", workflow: "workflow", data: "data" };

/**
 * The list and the one open item. Every item stays mounted and the others are hidden, so a sync still running in one
 * is not lost.
 */
export function SettingsScreen({
  title,
  items,
  footer,
  demoNotice,
}: {
  title: string;
  items: SettingsItem[];
  /** Below the open item, whichever it is. */
  footer?: ReactNode;
  demoNotice?: ReactNode;
}) {
  const params = useSearchParams();
  const [hash, setHash] = useState("");
  // The server never sees the hash, so it is read after the mount and again when the URL changes. A hash that goes
  // is not forgotten: closing a form or a section drops it, and the item must stay open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: params is a signal that the URL changed, not a value read here
  useEffect(() => {
    const now = window.location.hash.slice(1);
    if (HASHES[now]) setHash(now);
  }, [params]);

  const known = (id: string | null | undefined) => (items.some((i) => i.id === id) ? id : undefined);
  const picked = known(params.get("item"));
  const open = picked ?? known(TABS[params.get("tab") ?? ""]) ?? known(HASHES[hash]) ?? "jira";
  // What the hash names could not be scrolled to while its item was hidden.
  // biome-ignore lint/correctness/useExhaustiveDependencies: open is a signal that another item is showing
  useEffect(() => {
    if (hash) document.getElementById(hash)?.scrollIntoView({ block: "center" });
  }, [hash, open]);

  const pick = (id: string) => {
    const next = new URLSearchParams(window.location.search);
    next.delete("tab");
    next.set("item", id);
    window.history.replaceState(null, "", `${window.location.pathname}?${next}`);
    setHash("");
  };
  const divider = items.find((i) => i.status === undefined)?.id;

  return (
    <div className="flex max-w-none! flex-1 max-[900px]:flex-col">
      <section className="flex w-[372px] shrink-0 flex-col border-e border-line max-[900px]:w-full max-[900px]:border-0">
        <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3.5">
          <h2 className="text-xl font-semibold tracking-[-0.01em]">{title}</h2>
        </header>
        <div className="px-5 empty:hidden">{demoNotice}</div>
        <div className="flex flex-col gap-0.5 px-2.5 pb-5">
          {items.map((item) => {
            const on = item.id === open;
            return (
              <Fragment key={item.id}>
                {item.id === divider && <div className="mx-2.5 my-2 border-t border-line" />}
                <button
                  type="button"
                  aria-current={on ? "true" : undefined}
                  onClick={() => pick(item.id)}
                  className={`flex flex-col gap-0.5 rounded-[10px] px-2.5 py-[13px] text-start ${on ? "bg-sel" : "hover:bg-sel/55"}`}
                >
                  <span className="font-medium leading-[1.35]">{item.title}</span>
                  {item.status && (
                    <span className={`text-sm ${item.warn ? "text-accent" : "text-dim"}`}>{item.status}</span>
                  )}
                </button>
              </Fragment>
            );
          })}
        </div>
      </section>
      <div className={`min-w-0 flex-1${picked ? " max-[900px]:order-first" : ""}`}>
        <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
          {items.map((item) => (
            <div key={item.id} data-item={item.id} hidden={item.id !== open}>
              {item.content}
            </div>
          ))}
          {footer}
        </div>
      </div>
    </div>
  );
}
