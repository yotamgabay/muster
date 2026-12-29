"use client";
import { useEffect, useState, useTransition } from "react";
import { Dialog } from "@/components/dialog";
import { useStrings } from "@/components/strings";
import type { Mode } from "@/lib/db";
import { moveLines } from "../actions";
import { dirOf } from "../shared";
import { voiceText } from "./timeline";

/** The line being changed, and the lines that the same voice says in a row after it. */
interface Target {
  n: number;
  text: string;
  who: string;
  voice: number;
  after: number;
  last: number;
}
const BUTTON =
  "min-h-11 rounded-lg border border-line bg-panel px-3 text-sm font-medium hover:border-ink disabled:opacity-50";

/**
 * Changes who said a line, or a run of lines, in one click. The transcript's name buttons (data-fix) open it; one
 * listener and one dialog serve the whole page, however many lines there are.
 */
export function FixLines({
  meetingId,
  voices,
  from,
}: {
  meetingId: number;
  /** One entry per confirmed name, and one per suggested voice. */
  voices: { id: number; name: string; suggested: boolean }[];
  /** The data the page was drawn from. */
  from: Mode;
}) {
  const [target, setTarget] = useState<Target | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const strings = useStrings();
  const t = strings.transcript;
  // The page sends a suggested name marked in English; here the mark reads in the screen's language.
  const SUFFIX = ", not checked";
  const nameOf = (v: { name: string; suggested: boolean }) =>
    v.suggested && v.name.endsWith(SUFFIX)
      ? `${voiceText(v.name.slice(0, -SUFFIX.length), strings.timeline)}, ${strings.timeline.unchecked}`
      : voiceText(v.name, strings.timeline);

  useEffect(() => {
    const click = (e: MouseEvent) => {
      const button = (e.target as Element).closest<HTMLButtonElement>("button[data-fix]");
      if (!button) return;
      const line = document.getElementById(`l${button.dataset.fix}`);
      if (!line) return;
      let last = Number(line.id.slice(1));
      let after = 0;
      for (
        let next = line.nextElementSibling;
        next instanceof HTMLElement && next.dataset.voice === line.dataset.voice;
        next = next.nextElementSibling
      ) {
        after++;
        last = Number(next.id.slice(1));
      }
      setError("");
      setMore(false);
      setTarget({
        n: Number(line.id.slice(1)),
        text: line.querySelector("[data-text]")?.textContent ?? "",
        who: line.dataset.who ?? "",
        voice: Number(line.dataset.voice),
        after,
        last,
      });
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, []);

  // A line of a suggested voice may also go to its member's confirmed name, which is the same name without the mark.
  const unchecked = target !== null && voices.some((v) => v.id === target.voice && v.suggested);

  const save = (voiceId: number | null) => {
    if (!target) return;
    const last = more ? target.last : target.n;
    start(async () => {
      try {
        const r = await moveLines(meetingId, target.n, last, voiceId, from);
        if (r.ok) setTarget(null);
        else setError(r.message);
      } catch {
        setError(strings.timeline.notSaved);
      }
    });
  };

  return (
    <Dialog open={target !== null} onClose={() => setTarget(null)} title={t.whoSaid}>
      {target && (
        <div className="grid gap-4">
          <p dir={dirOf(target.text)} className="max-w-[65ch] [overflow-wrap:anywhere]">
            {target.text}
          </p>
          {target.after > 0 && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={more}
                disabled={busy}
                onChange={(e) => setMore(e.target.checked)}
                className="mt-1"
              />
              <span>{t.alsoAfter(target.after)}</span>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {voices.map((v) => (
              <button
                key={v.id}
                type="button"
                disabled={busy || v.id === target.voice || (!unchecked && v.name === target.who)}
                onClick={() => save(v.id)}
                className={BUTTON}
              >
                <bdi>{nameOf(v)}</bdi>
              </button>
            ))}
            <button type="button" disabled={busy} onClick={() => save(null)} className={BUTTON}>
              {t.someoneNew}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm font-medium">
              <bdi>{error}</bdi>
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
