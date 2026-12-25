"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Looks for progress only while something is running and the page is in view. */
export function useProgress(running: boolean, every = 5000) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => document.hidden || router.refresh(), every);
    return () => clearInterval(t);
  }, [running, router, every]);
}
