"use client";
import { type FormEvent, useId, useState, useTransition } from "react";
import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { saveMe } from "./actions";

/**
 * "Who are you?": the lead says their name once, and only their own tasks get a checkbox. Shown until it is set; the
 * Settings page changes it with the same field.
 */
export function WhoAmI({
  from,
  names,
  current = "",
  label = "Who are you?",
  visibleLabel = true,
}: {
  from: Mode;
  /** Names to pick from: active team members and guests. */
  names: string[];
  current?: string;
  label?: string;
  /** False when the heading above already says it: the label then names the input for screen readers only. */
  visibleLabel?: boolean;
}) {
  const [name, setName] = useState(current);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const id = useId();
  const send = (typed: string) =>
    start(async () => {
      try {
        const r = await saveMe(typed, from);
        setError(r.ok ? "" : r.message);
        if (r.ok && !typed) setName("");
      } catch {
        setError("Not saved. Is Troop still running?");
      }
    });
  const save = (e: FormEvent) => {
    e.preventDefault();
    send(name);
  };
  return (
    <form dir="ltr" onSubmit={save} className="mb-4 flex flex-wrap items-center gap-2">
      {visibleLabel && (
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
      )}
      <input
        id={id}
        aria-label={visibleLabel ? undefined : label}
        list={`${id}-names`}
        value={name}
        maxLength={80}
        autoComplete="off"
        onChange={(e) => setName(e.target.value)}
        className={inputClass.replace("w-full", "w-56")}
      />
      <datalist id={`${id}-names`}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <Button type="submit" disabled={busy || !name.trim()}>
        Save
      </Button>
      {current && (
        <button
          type="button"
          disabled={busy}
          onClick={() => send("")}
          className="text-sm text-dim underline underline-offset-2 hover:text-ink"
        >
          Clear
        </button>
      )}
      {error && (
        <p role="alert" className="w-full font-medium">
          {error}
        </p>
      )}
    </form>
  );
}
