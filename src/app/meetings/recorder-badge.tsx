"use client";
import Link from "next/link";
import { useDemo } from "@/components/shell-context";
import { useStrings } from "@/components/strings";
import { useRecorder } from "./recorder";
import { stamp } from "./shared";

/**
 * Shown in the sidebar, after Meetings, while a meeting is being recorded. The time replaces the count: "on" shows the
 * time, "paused" and "saving" show their word. The words that are not drawn are still read out.
 */
export function RecorderBadge() {
  const { id, status, seconds, problem } = useRecorder("badge");
  const demo = useDemo();
  const t = useStrings();
  if (!id) return null;
  const words = { on: t.recorder.recording, paused: t.recorder.paused, saving: t.recorder.saving };
  const word = status in words ? words[status as keyof typeof words] : "";
  const live = status === "on";
  return (
    <Link
      href={demo ? "/settings" : `/meetings/${id}`}
      title={demo && status !== "saving" ? t.recorder.switchToStop : undefined}
      className="flex min-h-11 shrink-0 items-center gap-1.5 px-1.5 text-[13px] font-semibold tabular-nums text-accent"
    >
      <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-spark" />
      {live ? <span className="sr-only">{word}</span> : <span>{word}</span>}
      {live ? <span>{stamp(seconds)}</span> : <span className="sr-only">{stamp(seconds)}</span>}
      {demo && status !== "saving" && <span className="sr-only">{t.recorder.switchToStop}</span>}
      {problem && <span className="sr-only">{problem}</span>}
    </Link>
  );
}
