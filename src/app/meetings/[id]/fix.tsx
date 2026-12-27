"use client";
import { useEffect, useState, useTransition } from "react";
import { Dialog } from "@/components/dialog";
import type { Mode } from "@/lib/db";
import { moveLines } from "../actions";
import { dirOf } from "../shared";

/** The line being changed, and the lines that the same voice says in a row after it. */
interface Target {
  n: number;
  text: string;
  who: string;
  after: number;
  last: number;
}
const BUTTON =
  "min-h-10 rounded-lg border border-line bg-panel px-3 text-sm font-medium hover:border-ink disabled:opacity-50";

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
  /** One entry per name on the page: the voice that stands for it. */
  voices: { id: number; name: string }[];
  /** The data the page was drawn from. */
  from: Mode;
}) {
  const [target, setTarget] = useState<Target | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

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
        after,
        last,
      });
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, []);

  const save = (voiceId: number | null) => {
    if (!target) return;
    const last = more ? target.last : target.n;
    start(async () => {
      try {
        const r = await moveLines(meetingId, target.n, last, voiceId, from);
        if (r.ok) setTarget(null);
        else setError(r.message);
      } catch {
        setError("Not saved. Is Muster still running?");
      }
    });
  };

  return (
    <Dialog open={target !== null} onClose={() => setTarget(null)} title="Who said this?">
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
              <span>
                Also the {target.after === 1 ? "1 line" : `${target.after} lines`} right after it by the same voice
              </span>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {voices.map((v) => (
              <button
                key={v.id}
                type="button"
                disabled={busy || v.name === target.who}
                onClick={() => save(v.id)}
                className={BUTTON}
              >
                <bdi>{v.name}</bdi>
              </button>
            ))}
            <button type="button" disabled={busy} onClick={() => save(null)} className={BUTTON}>
              Someone new
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm font-medium">
              {error}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
