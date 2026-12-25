"use client";
import { useState, useTransition } from "react";
import { inputClass } from "@/components/ui";
import { setVoice } from "../actions";

export interface VoiceRow {
  id: number;
  label: string;
  memberId: number | null;
  name: string;
  quotes: { text: string; at: number | null }[];
}
const OTHER = "other";

function VoiceName({ voice, team }: { voice: VoiceRow; team: { id: number; name: string }[] }) {
  const [choice, setChoice] = useState(voice.memberId ? String(voice.memberId) : voice.name ? OTHER : "");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const save = (memberId: number | null, name: string) =>
    start(async () => {
      try {
        const r = await setVoice(voice.id, memberId, name);
        setError(r.message);
      } catch {
        setError("Not saved. Is Muster still running?");
      }
    });
  const pick = (value: string) => {
    setChoice(value);
    if (value !== OTHER) save(value ? Number(value) : null, "");
  };
  return (
    <div className="grid content-start gap-2">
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

export function Voices({
  voices,
  team,
  sound,
}: {
  voices: VoiceRow[];
  team: { id: number; name: string }[];
  /** There is a recording to listen to. */
  sound: boolean;
}) {
  return (
    <ul className="divide-y divide-line">
      {voices.map((v) => (
        <li key={v.id} className="grid gap-x-6 gap-y-2 py-4 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_15rem]">
          <div className="min-w-0">
            <p dir="auto" className="font-medium">
              {v.label}
            </p>
            {v.quotes.map((q) => (
              <div key={q.text} className="mt-1 flex items-start gap-3">
                {sound && q.at !== null && (
                  <button
                    type="button"
                    data-at={q.at}
                    data-for={8}
                    className="shrink-0 text-sm underline underline-offset-2"
                  >
                    Listen
                  </button>
                )}
                <p dir="auto" className="line-clamp-2 min-w-0 flex-1 text-dim">
                  “{q.text}”
                </p>
              </div>
            ))}
          </div>
          <VoiceName voice={v} team={team} />
        </li>
      ))}
    </ul>
  );
}
