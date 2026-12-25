"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { Button, Field, inputClass } from "@/components/ui";
import { toDay } from "@/lib/dates";
import { decode, parseTranscript } from "@/lib/meetings/parse";
import { MEETING_KINDS, type MeetingKind, type Transcript } from "@/lib/types";
import { importMeeting } from "./actions";
import { KIND_LABEL, length } from "./shared";

const MAX_FILE = 60_000_000;

/** The file is read here, in the browser, so only the text itself reaches the server. */
export function ImportForm({ today }: { today: string }) {
  const router = useRouter();
  const [read, setRead] = useState<Transcript | null>(null);
  const [title, setTitle] = useState("");
  const [day, setDay] = useState(today);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

  const choose = async (file: File | undefined) => {
    setError("");
    setRead(null);
    if (!file) return;
    if (file.size > MAX_FILE)
      return setError("That file is too big for a transcript. Choose the text, not the recording.");
    const t = parseTranscript(decode(new Uint8Array(await file.arrayBuffer())));
    if (!t) return setError("No speech found in that file. Export it as JSON, SRT, VTT or TXT.");
    setRead(t);
    setTitle((old) => old || file.name.replace(/(\.[a-z]\w{1,9})+$/i, "").replace(/[_-]+/g, " "));
    setDay(toDay(new Date(file.lastModified)));
  };
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const kind = String(new FormData(e.currentTarget).get("kind"));
    start(async () => {
      try {
        const r = await importMeeting({ title, day, kind }, read);
        if (r.ok && r.id) router.push(`/meetings/${r.id}`);
        else setError(r.message);
      } catch {
        setError("Not saved. Is Muster still running?");
      }
    });
  };
  const known = read?.voices.filter(Boolean).length ?? 0;
  return (
    <form onSubmit={save} className="grid gap-4">
      <Field label="Transcript file" htmlFor="file" hint="JSON, SRT, VTT or TXT.">
        <input
          id="file"
          type="file"
          accept=".json,.srt,.vtt,.txt"
          onChange={(e) => choose(e.target.files?.[0])}
          className={`${inputClass} py-1.5 file:mr-3 file:rounded file:border-0 file:bg-sunk file:px-3 file:py-1 file:text-ink`}
        />
      </Field>
      {read && (
        <>
          <p className={`rounded-md px-3 py-2 text-sm ${known > 1 ? "bg-good-soft" : "bg-warn-soft"}`}>
            {known > 1
              ? `Found ${known} voices${read.seconds ? ` over ${length(read.seconds)}` : ""}.`
              : "The file doesn’t say who is speaking. Turn on speaker separation in your transcription tool and export it again, or go on with one voice."}
          </p>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem_11rem]">
            <Field label="Name" htmlFor="title">
              <input
                id="title"
                dir="auto"
                value={title}
                maxLength={120}
                onChange={(e) => setTitle(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Kind" htmlFor="kind">
              <select id="kind" name="kind" className={inputClass}>
                {MEETING_KINDS.map((k: MeetingKind) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Day" htmlFor="day">
              <input id="day" type="date" value={day} onChange={(e) => setDay(e.target.value)} className={inputClass} />
            </Field>
          </div>
          <Button type="submit" kind="primary" disabled={busy || !title.trim()} className="justify-self-start">
            {busy ? "Adding…" : "Add meeting"}
          </Button>
        </>
      )}
      {error && (
        <p role="alert" className="font-medium">
          {error}
        </p>
      )}
    </form>
  );
}
