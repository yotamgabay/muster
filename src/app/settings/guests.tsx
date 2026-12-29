"use client";
import { type FormEvent, type MouseEvent, useLayoutEffect, useRef, useState } from "react";
import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { Guest } from "@/lib/meetings/store";
import { type Result, forgetGuest, mergeGuests, renameGuest } from "./actions";
import { Status, useAction } from "./form";
import { Group } from "./group";

function GuestRow({ guest, others, mode }: { guest: Guest; others: Guest[]; mode: Mode }) {
  const { pending, result, run } = useAction();
  const [name, setName] = useState(guest.name);
  const [into, setInto] = useState("");
  const [asking, setAsking] = useState(false);
  // Where focus goes once the row is gone: the next row's Forget, then the previous one's, then the group heading.
  const next = useRef<(HTMLElement | null | undefined)[]>([]);
  useLayoutEffect(
    () => () => {
      if (!next.current.some(Boolean)) return;
      // The commit that drops the row also enables the buttons beside it, so focus waits until it is done.
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        next.current.find((el) => el?.isConnected)?.focus();
      });
    },
    [],
  );
  // A refused action leaves the row in place, so nothing may move focus later.
  const refused = (r: Result) => {
    if (r.ok) return;
    next.current = [];
    setAsking(false);
  };
  const aim = (button: HTMLElement) => {
    const row = button.closest("li");
    next.current = [
      row?.nextElementSibling?.querySelector<HTMLElement>("[data-forget]"),
      row?.previousElementSibling?.querySelector<HTMLElement>("[data-forget]"),
      button.closest("section")?.querySelector<HTMLElement>("h2"),
    ];
  };
  // A guest merged into or forgotten elsewhere is no longer a choice.
  const chosen = others.some((o) => String(o.id) === into) ? into : "";
  const rename = (e: FormEvent) => {
    e.preventDefault();
    run("rename", () => renameGuest(mode, guest.id, name));
  };
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <form onSubmit={rename} className="flex min-w-60 flex-1 gap-2">
          <input
            aria-label={`Name of ${guest.name}`}
            dir="auto"
            value={name}
            maxLength={80}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
          {name !== guest.name && (
            <Button type="submit" disabled={pending || !name.trim()}>
              Save
            </Button>
          )}
        </form>
        <span className="text-sm text-dim">
          {guest.meetings} {guest.meetings === 1 ? "meeting" : "meetings"}
        </span>
        {guest.voice && <span className="rounded-sm bg-sunk px-1.5 text-sm">Voice</span>}
        {others.length > 0 && (
          <select
            aria-label={`Same person as ${guest.name}`}
            value={chosen}
            disabled={pending}
            onChange={(e) => setInto(e.target.value)}
            className={`${inputClass} w-auto! max-w-full`}
          >
            <option value="">Same person as…</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        )}
        {chosen && (
          <>
            <Button
              aria-disabled={pending}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              onClick={(e: MouseEvent<HTMLButtonElement>) => {
                if (pending) return;
                aim(e.currentTarget);
                run("merge", () => mergeGuests(mode, guest.id, Number(chosen)), refused);
              }}
            >
              Merge
            </Button>
            <span className="text-sm text-dim">Cannot be undone</span>
          </>
        )}
        <Button
          data-forget
          aria-disabled={pending}
          aria-label={asking ? `Yes, forget ${guest.name}` : `Forget ${guest.name}`}
          onClick={(e: MouseEvent<HTMLButtonElement>) => {
            if (pending) return;
            if (!asking) return setAsking(true);
            aim(e.currentTarget);
            run("forget", () => forgetGuest(mode, guest.id), refused);
          }}
          onBlur={() => setAsking(false)}
          className={`${asking ? "bg-bad-soft! " : ""}aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
        >
          {asking ? "Yes, forget" : "Forget"}
        </Button>
      </div>
      <Status result={result} />
    </li>
  );
}

/** People outside the team whose names were typed in meetings. */
export function Guests({ guests, mode }: { guests: Guest[]; mode: Mode }) {
  return (
    <Group title="Guests">
      {guests.length > 0 ? (
        <ul className="max-h-80 min-w-0 divide-y divide-line overflow-y-auto">
          {guests.map((g) => (
            // Keyed by the saved name, so the box shows what was stored after a rename.
            <GuestRow key={`${g.id}-${g.name}`} guest={g} others={guests.filter((o) => o.id !== g.id)} mode={mode} />
          ))}
        </ul>
      ) : (
        <p className="text-dim">No guests yet</p>
      )}
    </Group>
  );
}
