"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState, useTransition } from "react";
import { Dialog } from "@/components/dialog";
import { ListenSwitch } from "@/components/listening";
import { DemoNotice } from "@/components/shell-context";
import { Button, Field, inputClass } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import type { Row } from "@/lib/knowledge/queue";
import type { en } from "@/strings/en";
import { dirOf, mmss, shown } from "../meetings/shared";
import { Avatar, Title } from "../today";
import { approveNote, dismissNote, editNote, removeNote } from "./actions";

type Words = typeof en.knowledge;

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

/** The screen's own messages in the screen's language; any other is shown as written. */
function said(message: string, t: Words): string {
  if (message === "A note cannot hold pay, sick days or passwords.") return t.refused;
  if (message === "That note is no longer waiting.") return t.gone;
  if (message === "Write the note in up to 400 characters.") return t.tooLong;
  if (message === "Troop did not answer.") return t.noAnswer;
  return message;
}

const waits = (row: Row) => row.type === "proposed" || row.type === "failed" || row.type === "run";

/** The list of notes and the one that is open. It stays mounted while the lead moves between notes. */
export function Knowledge({
  t,
  title,
  locale,
  today,
  demo,
  rows,
  picked,
  names,
  waiting,
}: {
  t: Words;
  title: string;
  locale: string;
  today: string;
  demo: boolean;
  rows: Row[];
  /** The key asked for in the address. */
  picked: string | undefined;
  names: string[];
  /** Approved notes are still on their way to GitHub. */
  waiting: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Row | null>(null);
  const [asking, setAsking] = useState<Row | null>(null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [editError, setEditError] = useState("");
  const [pending, start] = useTransition();
  const opened = useRef(false);

  const selected = rows.find((r) => r.key === picked) ?? rows[0];
  const sub = (r: Row) => (r.type === "proposed" ? `${t.proposed} · ${r.sub}` : (r.sub ?? t.heard));

  const q = query.trim().toLocaleLowerCase();
  const found = rows.filter((r) => !q || [r.title, sub(r), r.quote].some((s) => s.toLocaleLowerCase().includes(q)));

  // Keyed on what was asked for, not on the row shown: a refusal stays read when its row leaves the list.
  // biome-ignore lint/correctness/useExhaustiveDependencies: picked is the signal, not a value read here
  useEffect(() => {
    setMessage("");
    setEditError("");
  }, [picked]);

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

  const edit = (row: Row) => {
    setEditError("");
    setEditing(row);
  };

  // The dialog closes only when the note is saved. A refused edit keeps what was typed.
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const note = editing;
    if (!note) return;
    const form = new FormData(e.currentTarget);
    setBusy(`n${note.id}`);
    const r = await editNote(note.id, {
      text: String(form.get("text") ?? ""),
      speaker: String(form.get("speaker") ?? ""),
      dropReplaces: form.get("dropReplaces") !== null,
    });
    setBusy("");
    if (r.ok) setEditing(null);
    else setEditError(r.message || t.saveFailed);
    router.refresh();
  };

  const day = (d: string) =>
    !d ? "" : d === today ? t.today : formatDay(d, { day: "numeric", month: "short" }, locale);

  const source = (r: Row) => (
    <>
      <bdi>{r.who ?? t.unknown}</bdi>, <bdi>{r.meeting}</bdi>
      {r.at !== null && (
        <>
          , <bdi dir="ltr">{mmss(r.at)}</bdi>
        </>
      )}
    </>
  );

  return (
    <>
      <section className="flex w-[372px] shrink-0 flex-col border-e border-line max-[900px]:w-full max-[900px]:border-0">
        <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3.5">
          <h2 className="text-xl font-semibold tracking-[-0.01em]">{title}</h2>
          {!demo && <ListenSwitch />}
        </header>
        <div className="px-5 empty:hidden">
          <DemoNotice />
        </div>
        {rows.length === 0 ? (
          <div className="mx-5 mb-5 grid place-items-center rounded-[10px] border border-dashed border-line py-10 text-dim">
            <svg aria-hidden viewBox="0 0 24 24" className="size-8 fill-none stroke-current stroke-2">
              <path
                d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4zM5 17a3 3 0 0 1 3-3h11"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        ) : (
          <>
            <input
              type="search"
              aria-label={t.search}
              placeholder={t.search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="mx-5 mb-3.5 h-11 rounded-lg border border-line bg-panel px-3 text-sm"
            />
            <div
              id={found[0] && waits(found[0]) ? "proposed" : undefined}
              className="flex scroll-mt-24 flex-col gap-0.5 px-2.5 pb-5"
            >
              {found.map((r) => {
                const on = r.key === selected?.key;
                return (
                  <Link
                    key={r.key}
                    href={`/knowledge?note=${r.key}`}
                    aria-current={on ? "true" : undefined}
                    className={`flex items-start gap-3 rounded-[10px] px-2.5 py-[13px] ${on ? "bg-sel" : "hover:bg-sel/55"}`}
                  >
                    <Avatar name={r.who} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]">
                      <span className="font-medium leading-[1.35]">
                        <span dir="auto">{r.title}</span>
                      </span>
                      <span
                        className={`text-sm ${r.type === "failed" || r.type === "run" ? "text-accent" : "text-dim"}`}
                      >
                        <span dir="auto">{sub(r)}</span>
                      </span>
                    </span>
                    <span className="whitespace-nowrap text-[13px] text-dim">{day(r.day)}</span>
                  </Link>
                );
              })}
              {!found.length && <p className="px-2.5 text-sm text-dim">{t.nothing}</p>}
            </div>
          </>
        )}
      </section>
      <div className={`min-w-0 flex-1${picked ? " max-[900px]:order-first" : ""}`}>
        <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
          {message && (
            <p role="alert" className="rounded-md bg-warn-soft px-3 py-2 text-sm break-words">
              {said(message, t)}
            </p>
          )}
          {selected && (
            <>
              <Title text={selected.title} links={{}} />
              {selected.quote ? (
                <div dir={dirOf(selected.quote)} className="rounded-xl bg-side px-6 py-[22px]">
                  <p dir="auto" className="text-[19px] leading-[1.55] [overflow-wrap:anywhere]">
                    {shown(selected.quote)}
                  </p>
                  {selected.href ? (
                    <Link href={selected.href} className="mt-3 block min-h-7 text-sm text-brand">
                      {source(selected)}
                    </Link>
                  ) : (
                    // A note heard while listening has no meeting; one from a deleted meeting keeps its source.
                    selected.meeting && <p className="mt-3 text-sm text-dim">{source(selected)}</p>
                  )}
                </div>
              ) : (
                selected.type !== "run" &&
                selected.href && (
                  <Link href={selected.href} className="min-h-7 self-start text-sm text-brand">
                    <bdi>{selected.meeting}</bdi>
                  </Link>
                )
              )}
              {selected.old && (
                <p className="text-sm break-words">
                  <span className="text-dim">{t.replaces} </span>
                  <s>
                    <bdi>{selected.old}</bdi>
                  </s>
                </p>
              )}
              {selected.error && (
                <p className="text-sm break-words whitespace-pre-line text-accent">{selected.error}</p>
              )}
              {selected.type === "proposed" && (
                <div className="flex flex-wrap gap-2.5">
                  <Button kind="primary" disabled={!!busy} onClick={() => approve(selected.id)}>
                    {busy === `n${selected.id}` ? t.saving : t.approve}
                  </Button>
                  <Button disabled={!!busy} onClick={() => edit(selected)}>
                    {t.edit}
                  </Button>
                  <Button disabled={!!busy} onClick={() => send(`n${selected.id}`, () => dismissNote(selected.id))}>
                    {t.dismiss}
                  </Button>
                </div>
              )}
              {selected.type === "failed" && (
                <Button className="self-start" disabled={!!busy} onClick={() => send(`f${selected.id}`, pushed)}>
                  {busy === `f${selected.id}` ? t.trying : t.tryAgain}
                </Button>
              )}
              {selected.type === "run" && (
                <Button
                  className="self-start"
                  disabled={!!busy}
                  onClick={() =>
                    send(`r${selected.id}`, () => post({ action: "propose", meetingId: selected.id }).then(listed))
                  }
                >
                  {busy === `r${selected.id}` ? t.trying : t.tryAgain}
                </Button>
              )}
              {selected.type === "kept" && (
                <Button className="self-start" disabled={pending} onClick={() => setAsking(selected)}>
                  {t.deleteNote}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      <Dialog open={!!editing} onClose={() => setEditing(null)} title={t.editTitle}>
        {editing && (
          <form onSubmit={save} className="space-y-4">
            <Field label={t.note} htmlFor="note-text">
              <textarea
                id="note-text"
                name="text"
                dir="auto"
                rows={3}
                maxLength={400}
                defaultValue={editing.title}
                className={`${inputClass} py-2`}
              />
            </Field>
            <Field label={t.speaker} htmlFor="note-speaker">
              <input
                id="note-speaker"
                name="speaker"
                list="note-speakers"
                maxLength={100}
                defaultValue={editing.who ?? ""}
                placeholder={t.unknown}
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
                <span>{t.keepsOld}</span>
              </label>
            )}
            {editError && (
              <p role="alert" className="rounded-md bg-warn-soft px-3 py-2 text-sm break-words">
                {said(editError, t)}
              </p>
            )}
            <Button type="submit" kind="primary" disabled={!!busy}>
              {t.save}
            </Button>
          </form>
        )}
      </Dialog>
      <Dialog open={!!asking} onClose={() => setAsking(null)} title={t.deleteAsk} variant="center">
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="h-11 rounded-lg border border-line px-4 text-sm"
            onClick={() => setAsking(null)}
          >
            {t.keep}
          </button>
          <button
            type="button"
            disabled={pending}
            className="h-11 rounded-lg bg-brand px-4 text-sm text-on-brand disabled:opacity-50"
            onClick={() => {
              const id = asking?.id;
              if (id === undefined) return;
              setAsking(null);
              start(async () => {
                await removeNote(id);
              });
            }}
          >
            {t.remove}
          </button>
        </div>
      </Dialog>
    </>
  );
}
