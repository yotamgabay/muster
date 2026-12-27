"use client";
import Link from "next/link";
import { useDemo } from "@/components/shell-context";
import { useRecorder } from "./recorder";
import { stamp } from "./shared";

/** Shown on every page while a meeting is being recorded. */
export function RecorderBadge() {
  const { id, status, seconds, problem } = useRecorder();
  const demo = useDemo();
  if (!id) return null;
  const words = { on: "Recording", paused: "Paused", saving: "Saving", idle: "", starting: "" }[status];
  return (
    <Link
      href={demo ? "/settings" : `/meetings/${id}`}
      title={demo && status !== "saving" ? "Switch to your own data to stop" : undefined}
      className="flex min-h-9 items-center gap-2 rounded-lg bg-side-raised px-3 text-side-ink"
    >
      <span
        aria-hidden
        className={`size-2.5 shrink-0 rounded-full bg-accent ${status === "on" ? "animate-pulse motion-reduce:animate-none" : ""}`}
      />
      <span className="font-medium">{words}</span>
      <span className="tabular-nums">{stamp(seconds)}</span>
      {demo && status !== "saving" && <span className="sr-only">Switch to your own data to stop</span>}
      {problem && <span className="sr-only">{problem}</span>}
    </Link>
  );
}
