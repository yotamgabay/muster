"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Button, Field, inputClass } from "@/components/ui";
import { clock } from "@/lib/brain/markdown";
import type { Card, Run } from "@/lib/brain/store";
import { approveNote, dismissNote, editNote } from "./actions";

type Failed = { id: number; text: string; error: string };

/** Network work goes through the route, so a slow GitHub holds up no save in this tab. */
async function post(body: object): Promise<{ ok: boolean; message: string; listed?: boolean }> {
  try {
    const res = await fetch("/api/brain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, from: "live" }),
    });
    return await res.json();
  } catch {
    return { ok: false, message: "Troop did not answer." };
  }
}

/** A message the server already stored on an item in the list is not shown a second time above it. */
const listed = (r: { ok: boolean; message: string; listed?: boolean }) => (r.listed ? { ok: true, message: "" } : r);

export function Proposed({
  cards,
  failed,
  runs,
  names,
  waiting,
}: {
  cards: Card[];
  failed: Failed[];
  runs: Run[];
  names: string[];
  /** Approved notes are still on their way to GitHub. */
  waiting: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Card | null>(null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [editError, setEditError] = useState("");
  const opened = useRef(false);

  const send = async (key: string, job: () => Promise<{ ok: boolean; message?: string }>) => {
    setBusy(key);
    setMessage("");
    const r = await job();
    setMessage(r.ok ? "" : (r.message ?? ""));
    setBusy("");
    router.refresh();
  };

  // Unwritten notes are sent once when the page opens. No polling.
  useEffect(() => {
    if (opened.current || !waiting) return;
    opened.current = true;
    void post({ action: "push" }).then(() => router.refresh());
  }, [waiting, router]);

  const pushed = () => post({ action: "push" }).then(listed);

  const approve = (id: number) =>
    send(`n${id}`, async () => {
      const r = await approveNote(id);
      return r.ok ? pushed() : r;
    });

  const edit = (c: Card) => {
    setEditError("");
    setEditing(c);
  };

  // The dialog closes only when the note is saved. A refused edit keeps what was typed.
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const card = editing;
    if (!card) return;
    const form = new FormData(e.currentTarget);
    setBusy(`n${card.id}`);
    const r = await editNote(card.id, {
      text: String(form.get("text") ?? ""),
      speaker: String(form.get("speaker") ?? ""),
      dropReplaces: form.get("dropReplaces") !== null,
    });
    setBusy("");
    if (r.ok) setEditing(null);
    else setEditError(r.message || "The note could not be saved.");
    router.refresh();
  };

  if (!cards.length && !failed.length && !runs.length) return null;
  return (
    <section id="proposed" className="flex scroll-mt-24 flex-col gap-3">
      <h2 className="text-lg font-bold">Proposed</h2>
      {message && (
        <p role="alert" className="rounded-md bg-warn-soft px-3 py-2 text-sm break-words">
          {message}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {cards.map((c) => (
          <li key={c.id} className="rounded-[10px] border border-line bg-panel p-4">
            <p dir="auto" className="font-medium break-words">
              {c.text}
            </p>
            <p className="mt-1 flex flex-wrap gap-x-2 text-sm text-dim">
              <bdi>{c.who || "unknown"}</bdi>
              {c.at !== null && <span className="tabular-nums">· {clock(c.at)}</span>}
              <span>·</span>
              <Link href={`/meetings/${c.meetingId}`} className="underline underline-offset-2">
                <bdi>{c.meeting}</bdi>
              </Link>
              <time dateTime={c.day} className="tabular-nums">
                · {c.day}
              </time>
            </p>
            <blockquote dir="auto" className="mt-2 border-s-2 border-line ps-3 text-sm text-dim break-words">
              {c.quote}
            </blockquote>
            {c.old && (
              <p className="mt-2 text-sm break-words">
                <span className="text-dim">Replaces: </span>
                <s>
                  <bdi>{c.old}</bdi>
                </s>
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button kind="primary" disabled={!!busy} onClick={() => approve(c.id)}>
                {busy === `n${c.id}` ? "Saving…" : "Approve"}
              </Button>
              <Button disabled={!!busy} onClick={() => edit(c)}>
                Edit
              </Button>
              <Button disabled={!!busy} onClick={() => send(`n${c.id}`, () => dismissNote(c.id))}>
                Dismiss
              </Button>
            </div>
          </li>
        ))}
        {failed.map((f) => (
          <li key={`f${f.id}`} className="rounded-[10px] border border-line bg-panel p-4">
            <p dir="auto" className="font-medium break-words">
              {f.text}
            </p>
            <p className="mt-1 mb-3 text-sm break-words text-accent">{f.error}</p>
            <Button disabled={!!busy} onClick={() => send(`f${f.id}`, pushed)}>
              {busy === `f${f.id}` ? "Trying…" : "Try again"}
            </Button>
          </li>
        ))}
        {runs.map((r) => (
          <li key={`r${r.meetingId}`} className="rounded-[10px] border border-line bg-panel p-4">
            <p className="font-medium break-words">
              <bdi>{r.title}</bdi>
            </p>
            <p className="mt-1 mb-3 text-sm break-words whitespace-pre-line text-dim">{r.message}</p>
            <Button
              disabled={!!busy}
              onClick={() =>
                send(`r${r.meetingId}`, () => post({ action: "propose", meetingId: r.meetingId }).then(listed))
              }
            >
              {busy === `r${r.meetingId}` ? "Trying…" : "Try again"}
            </Button>
          </li>
        ))}
      </ul>
      <Dialog open={!!editing} onClose={() => setEditing(null)} title="Edit note">
        {editing && (
          <form onSubmit={save} className="space-y-4">
            <Field label="Note" htmlFor="note-text">
              <textarea
                id="note-text"
                name="text"
                dir="auto"
                rows={3}
                maxLength={400}
                defaultValue={editing.text}
                className={`${inputClass} py-2`}
              />
            </Field>
            <Field label="Speaker" htmlFor="note-speaker">
              <input
                id="note-speaker"
                name="speaker"
                list="note-speakers"
                maxLength={100}
                defaultValue={editing.who}
                placeholder="unknown"
                className={inputClass}
              />
              <datalist id="note-speakers">
                {names.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </Field>
            {editing.old && (
              <label className="flex min-h-8 items-center gap-2">
                <input type="checkbox" name="dropReplaces" className="size-4 accent-ink" />
                <span>Does not replace the old note</span>
              </label>
            )}
            {editError && (
              <p role="alert" className="rounded-md bg-warn-soft px-3 py-2 text-sm break-words">
                {editError}
              </p>
            )}
            <Button type="submit" kind="primary" disabled={!!busy}>
              Save
            </Button>
          </form>
        )}
      </Dialog>
    </section>
  );
}
