"use client";
import { useId, useState, useTransition } from "react";
import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { confirmVoice, mergeVoices, type Result, removeSuggestion, setVoice } from "../actions";
import { dirOf, shown } from "../shared";

export interface VoiceRow {
  id: number;
  label: string;
  memberId: number | null;
  name: string;
  /** The guest the name stands for, when it is one in the guest list. */
  guestId?: number | null;
  /** Named by Troop from the voice, and not checked yet. */
  suggested: boolean;
  quotes: { text: string; at: number | null }[];
}
const OTHER = "other";

type Person = { id: number; name: string };

export function VoiceName({
  voice,
  team,
  guests = [],
  from,
}: {
  voice: VoiceRow;
  team: Person[];
  guests?: Person[];
  from: Mode;
}) {
  const list = useId();
  const saved = voice.memberId ? String(voice.memberId) : voice.guestId ? `g${voice.guestId}` : voice.name ? OTHER : "";
  const [choice, setChoice] = useState(saved);
  const [was, setWas] = useState(saved);
  // A merge can give this voice a name it did not have: the select follows the saved choice, without a new mount.
  if (was !== saved) {
    setWas(saved);
    setChoice(saved);
  }
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  // `undo` puts the select back when the server refuses the save, so it shows what is really saved.
  const run = (act: () => Promise<Result>, undo?: () => void) =>
    start(async () => {
      try {
        const r = await act();
        if (!r.ok) undo?.();
        setError(r.message);
      } catch {
        undo?.();
        setError("Not saved. Is Troop still running?");
      }
    });
  const save = (memberId: number | null, name: string, guestId?: number, undo?: () => void) =>
    run(() => setVoice(voice.id, memberId, name, from, guestId ?? null), undo);
  const pick = (value: string) => {
    setChoice(value);
    if (value === OTHER) return;
    const undo = () => setChoice(saved);
    const guest = guests.find((g) => `g${g.id}` === value);
    if (guest) save(null, guest.name, guest.id, undo);
    else save(value ? Number(value) : null, "", undefined, undo);
  };
  return (
    <div className="grid content-start gap-2">
      {voice.suggested && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm">Suggested from their voice</p>
          <Button kind="primary" disabled={busy} onClick={() => run(() => confirmVoice(voice.id, from))}>
            Confirm
          </Button>
          <Button disabled={busy} onClick={() => run(() => removeSuggestion(voice.id, from))}>
            Remove
          </Button>
        </div>
      )}
      <select
        aria-label={`Who is ${voice.label}?`}
        value={choice}
        disabled={busy}
        onChange={(e) => pick(e.target.value)}
        className={inputClass}
      >
        <option value="">Choose a person</option>
        {team.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
        {guests.length > 0 && (
          <optgroup label="Guests">
            {guests.map((g) => (
              <option key={g.id} value={`g${g.id}`}>
                {g.name}
              </option>
            ))}
          </optgroup>
        )}
        <option value={OTHER}>Someone else…</option>
      </select>
      {choice === OTHER && (
        <input
          key={voice.name}
          aria-label={`Name for ${voice.label}`}
          placeholder="Their name"
          dir="auto"
          defaultValue={voice.memberId ? "" : voice.name}
          maxLength={80}
          // Against what the box started with, so leaving a member's empty box untouched clears nothing.
          onBlur={(e) => {
            const typed = e.target.value.trim();
            if (typed !== e.target.defaultValue.trim()) save(null, typed, guests.find((g) => g.name === typed)?.id);
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          list={guests.length ? list : undefined}
          className={inputClass}
        />
      )}
      {choice === OTHER && guests.length > 0 && (
        <datalist id={list}>
          {guests.map((g) => (
            <option key={g.id} value={g.name} label="Guest" />
          ))}
        </datalist>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * "Same person as": this voice's lines and tasks go into the chosen one. Nothing brings the voice back, so the button
 * says so.
 */
function Merge({ voice, others, from, word }: { voice: VoiceRow; others: VoiceRow[]; from: Mode; word: string }) {
  const [into, setInto] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const merge = () =>
    start(async () => {
      try {
        const r = await mergeVoices(voice.id, Number(into), from);
        setError(r.message);
        if (r.ok) setInto("");
      } catch {
        setError("Not saved. Is Troop still running?");
      }
    });
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={`Same person as ${voice.label}`}
          value={into}
          disabled={busy}
          onChange={(e) => setInto(e.target.value)}
          className={`${inputClass} w-auto! max-w-full`}
        >
          <option value="">Same person as…</option>
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name ? `${o.label} · ${o.name}${o.suggested ? `, ${word}` : ""}` : o.label}
            </option>
          ))}
        </select>
        {into && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={merge}
              className="min-h-11 rounded-lg border border-line px-3 text-sm font-medium hover:border-ink disabled:opacity-50"
            >
              Merge
            </button>
            <span className="text-sm text-dim">Cannot be undone</span>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

/** The label changes with data-on, which the player sets; see sound.tsx. */
function Listen({ at }: { at: number }) {
  return (
    <button
      type="button"
      data-at={at}
      data-for={8}
      className="group inline-flex min-h-7 w-20 shrink-0 items-center justify-center gap-1.5 rounded-md border border-line text-sm font-medium hover:border-ink data-on:border-brand"
    >
      <svg aria-hidden viewBox="0 0 12 12" className="size-2.5 fill-current">
        <path d="M2 1v10l9-5z" className="group-data-on:hidden" />
        <path d="M2 2h8v8H2z" className="hidden group-data-on:block" />
      </svg>
      <span className="group-data-on:hidden">Listen</span>
      <span className="hidden group-data-on:inline">Stop</span>
    </button>
  );
}

export function Voices({
  voices,
  team,
  guests,
  sound,
  from,
  word,
}: {
  voices: VoiceRow[];
  team: Person[];
  guests?: Person[];
  /** There is a recording to listen to. */
  sound: boolean;
  /** The data the page was drawn from. */
  from: Mode;
  /** "not checked" in the meeting's language. */
  word: string;
}) {
  return (
    <ul className="@container divide-y divide-line">
      {voices.map((v) => (
        <li
          key={v.id}
          className="grid items-start gap-x-8 gap-y-3 py-4 first:pt-0 last:pb-0 @xl:grid-cols-[15rem_minmax(0,1fr)]"
        >
          <div>
            <p className="mb-1 font-medium">
              <bdi>{v.label}</bdi>
            </p>
            {/* Keyed by the name and its state, so the choice on screen follows a change made elsewhere. */}
            <VoiceName
              key={`${v.memberId ?? ""}|${v.guestId ?? ""}|${v.name}|${v.suggested}`}
              voice={v}
              team={team}
              guests={guests}
              from={from}
            />
            {voices.length > 1 && (
              <div className="mt-3">
                <Merge voice={v} others={voices.filter((x) => x.id !== v.id)} from={from} word={word} />
              </div>
            )}
          </div>
          <ul className="grid gap-2">
            {v.quotes.map((q) => (
              // The words start right beside their button, whichever way they are read.
              <li key={q.text} dir={dirOf(q.text)} className="flex items-start gap-3">
                {sound && q.at !== null && <Listen at={q.at} />}
                <p className="line-clamp-2 min-w-0 max-w-[65ch] flex-1 [overflow-wrap:anywhere]">{shown(q.text)}</p>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
