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
    const onVisibility = () => {
      start();
      if (!document.hidden) router.refresh();
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [running, router, every]);
}
