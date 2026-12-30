"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useStrings } from "@/components/strings";
import { buttonClass } from "@/components/ui";
import { record, useRecorder } from "./recorder";
import { mmss } from "./shared";

/** Records at once. While a meeting is recorded it shows the time and leads to it. */
export function RecordNow({ live, today }: { live: boolean; today: string }) {
  const t = useStrings().library;
  const router = useRouter();
  const recorder = useRecorder("badge");
  const [error, setError] = useState("");
  const look = `${buttonClass.primary} min-h-[46px] whitespace-nowrap px-[18px]`;

  if (recorder.id)
    return (
      <Link href={`/meetings/${recorder.id}`} className={look}>
        {t.recording(mmss(recorder.seconds))}
      </Link>
    );
  const start = async () => {
    if (!live) {
      // The New meeting dialog opens on ?new=, and says why sample data cannot record.
      const url = new URL(window.location.href);
      url.searchParams.set("new", String(Date.now()));
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      return;
    }
    setError("");
    try {
      const r = await record({ title: t.kinds.other, day: today, kind: "other", withId: null }, 0);
      if (typeof r === "number") router.push(`/meetings/${r}`);
      else setError(r);
    } catch {
      setError(t.notSavedFile);
    }
  };
  return (
    <>
      <button type="button" disabled={recorder.status !== "idle"} onClick={start} className={look}>
        {t.recordNow}
      </button>
      {error && (
        <p role="alert" className="basis-full rounded-md bg-bad-soft px-3 py-2 font-medium">
          {error}
        </p>
      )}
    </>
  );
}
