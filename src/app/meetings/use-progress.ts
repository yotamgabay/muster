"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Looks for progress only while something is running and the page is in view. Hidden, no timer runs; when the page is
 * shown again, it looks at once and the timer starts again.
 */
export function useProgress(running: boolean, every = 5000) {
  const router = useRouter();
  useEffect(() => {
    if (!running) return;
    let t: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(t);
      t = document.hidden ? undefined : setInterval(() => router.refresh(), every);
    };
    const onVisible = () => {
      if (document.hidden) return;
      router.refresh();
      start();
    };
    start();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [running, router, every]);
}
