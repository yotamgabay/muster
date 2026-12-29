"use client";
import { type FormEvent, useState } from "react";
import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { Guest } from "@/lib/meetings/store";
import { forgetGuest, mergeGuests, renameGuest } from "./actions";
import { Status, useAction } from "./form";
import { Group } from "./group";

function GuestRow({ guest, others, mode }: { guest: Guest; others: Guest[]; mode: Mode }) {
  const { pending, result, run } = useAction();
  const [name, setName] = useState(guest.name);
  const [into, setInto] = useState("");
  const [asking, setAsking] = useState(false);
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
            <Button disabled={pending} onClick={() => run("merge", () => mergeGuests(mode, guest.id, Number(chosen)))}>
              Merge
            </Button>
            <span className="text-sm text-dim">Cannot be undone</span>
          </>
        )}
        <Button
          disabled={pending}
          aria-label={asking ? `Yes, forget ${guest.name}` : `Forget ${guest.name}`}
          onClick={() => (asking ? run("forget", () => forgetGuest(mode, guest.id)) : setAsking(true))}
          onBlur={() => setAsking(false)}
          className={asking ? "bg-bad-soft!" : ""}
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
