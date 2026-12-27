"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useDemo } from "@/components/shell-context";
import { Button, Field, inputClass } from "@/components/ui";
import { toDay } from "@/lib/dates";
import { decode, parseTranscript } from "@/lib/meetings/parse";
import { MEETING_KINDS } from "@/lib/types";
import { importMeeting } from "./actions";
import { PeopleSelect } from "./people-select";
import { record, sendFile, useRecorder } from "./recorder";
import { KIND_LABEL } from "./shared";

const TEXT = /\.(json|srt|vtt|txt)$/i;
const MAX_TEXT = 60_000_000;
const MAX_SOUND = 1_900_000_000;

/**
 * Record now, or bring a recording or a finished transcript. All three end up on the meeting's page.
 * A new `focusKey` (from ?new= in the URL) puts focus on Record, but never starts it.
 * `onError` runs whenever an error is shown, so a dialog that was closed can open again.
 */
export function NewMeeting({
  today,
  focusKey = "",
  onError,
}: {
  today: string;
  focusKey?: string;
  onError?: () => void;
}) {
  const router = useRouter();
  const recorder = useRecorder();
  const demo = useDemo();
  const form = useRef<HTMLFormElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const recordButton = useRef<HTMLButtonElement | null>(null);
  // Set before the dialog opens, so the browser focuses Record when showModal() runs.
  const onRecord = (el: HTMLButtonElement | null) => {
    recordButton.current = el;
    if (focusKey) el?.setAttribute("autofocus", "");
    else el?.removeAttribute("autofocus");
  };
  useEffect(() => {
    if (focusKey) recordButton.current?.focus();
  }, [focusKey]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const fail = (message: string) => {
    setError(message);
    onError?.();
  };

  const about = (file?: File) => {
    const f = new FormData(form.current ?? undefined);
    const kind = String(f.get("kind")) as keyof typeof KIND_LABEL;
    const named = file?.name.replace(/(\.[a-z]\w{1,9})+$/i, "").replace(/[_-]+/g, " ");
    return {
      title: String(f.get("title")).trim() || named || KIND_LABEL[kind],
      day: file ? toDay(new Date(file.lastModified)) : today,
      kind,
      people: Number(f.get("people")),
    };
  };
  const run = async (label: string, job: () => Promise<number | string>) => {
    setError("");
    setBusy(label);
    try {
      const r = await job();
      if (typeof r === "number") router.push(`/meetings/${r}`);
      else fail(r);
    } catch {
      fail("Not saved. Is Muster still running?");
    } finally {
      setBusy("");
    }
  };
  const start = (e: FormEvent) => {
    e.preventDefault();
    const { people, ...a } = about();
    void run("Starting…", () => record(a, people));
  };
  const bring = (file: File | undefined) => {
    if (!file) return;
    const { people, ...a } = about(file);
    if (picker.current) picker.current.value = "";
    if (file.size > (TEXT.test(file.name) ? MAX_TEXT : MAX_SOUND)) return fail("That file is too big.");
    if (!TEXT.test(file.name))
      return void run("Opening the recording…", () =>
        sendFile(file, a, people, (share) => setBusy(`Saving ${Math.round(share * 100)}%`)),
      );
    void run("Reading…", async () => {
      const t = parseTranscript(decode(new Uint8Array(await file.arrayBuffer())));
      if (!t) return "No speech was found in that file.";
      const r = await importMeeting(a, t);
      return r.id ?? r.message;
    });
  };
  if (recorder.id)
    return (
      <p>
        A meeting is being recorded.{" "}
        {demo ? (
          <Link href="/settings" className="font-medium underline underline-offset-2">
            Switch to your own data to stop it
          </Link>
        ) : (
          <Link href={`/meetings/${recorder.id}`} className="font-medium underline underline-offset-2">
            Go to it
          </Link>
        )}
      </p>
    );
  const off = busy !== "" || recorder.status !== "idle";
  return (
    <form ref={form} onSubmit={start} className="grid gap-4">
      <div className="grid items-end gap-x-3 gap-y-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Name" htmlFor="title">
            <input
              id="title"
              name="title"
              dir="auto"
              maxLength={120}
              autoComplete="off"
              placeholder="You can add this later"
              className={inputClass}
            />
          </Field>
        </div>
        <Field label="Kind" htmlFor="kind">
          <select id="kind" name="kind" className={inputClass}>
            {MEETING_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="People talking" htmlFor="people">
          <PeopleSelect id="people" />
        </Field>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <Button ref={onRecord} type="submit" kind="primary" disabled={off}>
            <span aria-hidden className="size-2.5 rounded-full bg-current" />
            Record
          </Button>
          <Button disabled={off} onClick={() => picker.current?.click()}>
            Choose a file
          </Button>
          <input
            ref={picker}
            id="file"
            type="file"
            aria-label="Recording or transcript"
            accept="audio/*,video/mp4,video/webm,.json,.srt,.vtt,.txt"
            onChange={(e) => bring(e.target.files?.[0])}
            className="hidden"
          />
        </div>
      </div>
      <p role="status" className="font-medium empty:hidden">
        {busy}
      </p>
      {error && (
        <p role="alert" className="rounded-md bg-bad-soft px-3 py-2 font-medium">
          {error}
        </p>
      )}
      <div className="text-sm text-dim">
        <p>Tell people that you are recording. The recording stays on this computer.</p>
        <p>Knowing how many people talk helps to tell the voices apart. A file can be a recording or a transcript.</p>
      </div>
    </form>
  );
}
