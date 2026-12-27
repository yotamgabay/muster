"use client";
import { useState, useTransition } from "react";
import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { confirmVoice, type Result, setVoice } from "../actions";
import { dirOf, shown } from "../shared";

export interface VoiceRow {
  id: number;
  label: string;
  memberId: number | null;
  name: string;
  /** Named by Muster from the voice, and not checked yet. */
  suggested: boolean;
  quotes: { text: string; at: number | null }[];
}
const OTHER = "other";

function VoiceName({ voice, team, from }: { voice: VoiceRow; team: { id: number; name: string }[]; from: Mode }) {
  const [choice, setChoice] = useState(voice.memberId ? String(voice.memberId) : voice.name ? OTHER : "");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const run = (act: () => Promise<Result>) =>
    start(async () => {
      try {
        const r = await act();
        setError(r.message);
      } catch {
        setError("Not saved. Is Muster still running?");
      }
    });
  const save = (memberId: number | null, name: string) => run(() => setVoice(voice.id, memberId, name, from));
  const pick = (value: string) => {
    setChoice(value);
    if (value !== OTHER) save(value ? Number(value) : null, "");
  };
  return (
    <div className="grid content-start gap-2">
      {voice.suggested && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm">Suggested from their voice</p>
          <Button kind="primary" disabled={busy} onClick={() => run(() => confirmVoice(voice.id, from))}>
            Confirm
          </Button>
          <Button disabled={busy} onClick={() => save(null, "")}>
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
        <option value={OTHER}>Someone else…</option>
      </select>
      {choice === OTHER && (
        <input
          aria-label={`Name for ${voice.label}`}
          placeholder="Their name"
          dir="auto"
          defaultValue={voice.memberId ? "" : voice.name}
          maxLength={80}
          onBlur={(e) => e.target.value.trim() !== voice.name && save(null, e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className={inputClass}
        />
      )}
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
  sound,
  from,
}: {
  voices: VoiceRow[];
  team: { id: number; name: string }[];
  /** There is a recording to listen to. */
  sound: boolean;
  /** The data the page was drawn from. */
  from: Mode;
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
              key={`${v.memberId ?? ""}|${v.name}|${v.suggested}`}
              voice={v}
              team={team}
              from={from}
            />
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
