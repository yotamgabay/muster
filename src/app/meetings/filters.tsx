"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useStrings } from "@/components/strings";
import type { MeetingKind } from "@/lib/types";
import { kept, picked } from "./filter";

/** The kind buttons and the people chips above a list of meetings. Both live in the address (?kind=, ?who=). */
export function Filters({
  rows,
  members,
}: {
  rows: { kind: MeetingKind; people: number[] }[];
  members: { id: number; name: string }[];
}) {
  const t = useStrings().library;
  const params = useSearchParams();
  const router = useRouter();
  const f = picked(rows, params);

  // Edits the address in place. A search is run again by the server, so it goes through the router.
  const change = (edit: (url: URL) => void) => {
    const url = new URL(window.location.href);
    edit(url);
    const href = `${url.pathname}${url.search}${url.hash}`;
    if (url.searchParams.has("q")) router.replace(href, { scroll: false });
    else window.history.replaceState(null, "", href);
  };
  const chooseKind = (k: MeetingKind | null) =>
    change((url) => {
      if (k) url.searchParams.set("kind", k);
      else url.searchParams.delete("kind");
    });
  const togglePerson = (id: number) => {
    const who = f.who.includes(id) ? f.who.filter((w) => w !== id) : [...f.who, id];
    change((url) => {
      url.searchParams.delete("who");
      for (const w of who) url.searchParams.append("who", String(w));
    });
  };

  return (
    <>
      {f.kinds.length > 1 && (
        <fieldset
          aria-label={t.kindLabel}
          className="mx-0 mt-0 mb-4 flex min-w-0 gap-1 overflow-x-auto border-b border-line p-0"
        >
          {[null, ...f.kinds].map((k) => {
            const on = k === f.kind;
            return (
              <button
                key={k ?? "all"}
                type="button"
                aria-pressed={on}
                onClick={() => chooseKind(k)}
                className={`-outline-offset-2 min-h-11 shrink-0 border-b-[3px] px-3 ${on ? "border-brand font-semibold text-ink" : "border-transparent text-dim hover:text-ink"}`}
              >
                {k ? t.kinds[k] : t.all}
              </button>
            );
          })}
        </fieldset>
      )}
      {members.length > 0 && (
        <fieldset
          aria-label={t.peopleLabel}
          className="mb-4 flex max-h-32 flex-wrap gap-2 overflow-y-auto border-0 p-0"
        >
          {members.map((m) => {
            const on = f.who.includes(m.id);
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={on}
                onClick={() => togglePerson(m.id)}
                className={`-outline-offset-2 h-9 rounded-full border px-3 ${on ? "border-ink bg-ink font-medium text-ground" : "border-line text-dim"}`}
              >
                <bdi>{m.name}</bdi>
              </button>
            );
          })}
        </fieldset>
      )}
    </>
  );
}

/** The kind and people in the address, as hidden fields, so that a search keeps them. */
export function Kept() {
  const k = kept(useSearchParams());
  return (
    <>
      {k.kind && <input type="hidden" name="kind" value={k.kind} />}
      {k.who.map((w) => (
        <input key={w} type="hidden" name="who" value={w} />
      ))}
    </>
  );
}

/** Ends the search, but keeps the kind and people chosen. */
export function ClearSearch() {
  const t = useStrings().library;
  const k = kept(useSearchParams());
  const keep = new URLSearchParams();
  if (k.kind) keep.set("kind", k.kind);
  for (const w of k.who) keep.append("who", w);
  const query = keep.toString();
  return (
    <Link href={query ? `/meetings?${query}` : "/meetings"} className="font-medium underline underline-offset-2">
      {t.clear}
    </Link>
  );
}
