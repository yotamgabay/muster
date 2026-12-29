"use client";
import { type FormEvent, useEffect, useState, useTransition } from "react";
import { Dialog } from "@/components/dialog";
import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { fixWord, undoWord } from "../actions";
import { dirOf } from "../shared";

/** The last fix, and the token that undoes it. */
interface Done {
  heard: string;
  word: string;
  undo: string;
}
const FAILED = "Not saved. Is Troop still running?";

/**
 * Moves focus to the Summary's Edit button, the control just below the bar, before the bar goes.
 * The header's first link when it is not there.
 */
const focusAfter = () => {
  const el =
    document.querySelector<HTMLElement>("[data-after-words]") ?? document.querySelector<HTMLElement>("header a");
  el?.focus();
};

/**
 * Fixes a word everywhere it is in this meeting. A click or Enter on a word (data-word, see marked.tsx) opens the dialog;
 * one listener serves the whole page. After a fix, one bar above the summary offers Undo.
 */
export function FixWords({ meetingId, from }: { meetingId: number; from: Mode }) {
  const [open, setOpen] = useState(false);
  const [heard, setHeard] = useState("");
  const [word, setWord] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    const begin = (el: Element) => {
      setHeard(el.getAttribute("data-word") ?? "");
      setWord("");
      setError("");
      setOpen(true);
    };
    const click = (e: MouseEvent) => {
      const el = (e.target as Element).closest?.("[data-word]");
      // Selecting text is not a fix; the word is still in the text.
      if (!el || (window.getSelection()?.toString() ?? "") !== "") return;
      // Inside a tick box's label, a click must not tick the task.
      e.preventDefault();
      begin(el);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const el = (e.target as Element).closest?.("[data-word]");
      if (!el) return;
      e.preventDefault();
      begin(el);
    };
    document.addEventListener("click", click);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("click", click);
      document.removeEventListener("keydown", key);
    };
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    start(async () => {
      try {
        const r = await fixWord(meetingId, heard, word, from);
        if (r.ok && r.undo) {
          setDone({ heard: heard.trim(), word: word.trim(), undo: r.undo });
          setOpen(false);
        } else setError(r.message);
      } catch {
        setError(FAILED);
      }
    });
  };
  const undo = () => {
    if (!done) return;
    start(async () => {
      try {
        const r = await undoWord(meetingId, done.undo, from);
        if (r.ok) {
          focusAfter();
          setDone(null);
        } else setError(r.message);
      } catch {
        setError(FAILED);
      }
    });
  };

  return (
    <>
      {done && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-4 py-2 text-sm"
        >
          <span>
            <bdi dir={dirOf(done.heard)}>{done.heard}</bdi> → <bdi dir={dirOf(done.word)}>{done.word}</bdi>
          </span>
          <button
            type="button"
            aria-disabled={busy}
            onClick={() => {
              if (!busy) undo();
            }}
            className="font-medium underline underline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            Undo
          </button>
          {error && !open && (
            <span role="alert" className="font-medium">
              {error}
            </span>
          )}
          <button
            type="button"
            aria-label="Close"
            onClick={() => {
              focusAfter();
              setDone(null);
            }}
            className="ms-auto grid size-6 place-items-center rounded-sm text-dim hover:bg-sunk hover:text-ink"
          >
            ×
          </button>
        </div>
      )}
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
          setError("");
        }}
        title="Fix word"
      >
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <label className="grid gap-1 text-sm">
            Heard as
            <input
              value={heard}
              maxLength={60}
              autoComplete="off"
              dir={dirOf(heard)}
              onChange={(e) => setHeard(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Correct
            <input
              autoFocus
              value={word}
              maxLength={60}
              autoComplete="off"
              dir={word ? dirOf(word) : dirOf(heard)}
              onChange={(e) => setWord(e.target.value)}
              className={inputClass}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm font-medium">
              {error}
            </p>
          )}
          <div>
            <Button type="submit" kind="primary" disabled={busy || !heard.trim() || !word.trim()}>
              Fix
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
