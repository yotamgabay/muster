"use client";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useRef } from "react";

/**
 * Opens the closed section around this part when the link's hash names it (such as /settings#historyDays), and brings
 * the element into view. Nothing else changes.
 */
export function OpenOnHash({ id, children }: { id: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const params = useSearchParams();
  // The URL changes without a new mount when the link is pressed on Settings, so params reruns this then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: params is a signal that the URL changed, not a value read here
  useEffect(() => {
    const section = ref.current?.closest("details");
    // Closing the section drops its hash, so the next press of the link is a real URL change.
    const onToggle = () => {
      if (section && !section.open && window.location.hash === `#${id}`) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
    };
    section?.addEventListener("toggle", onToggle);
    if (window.location.hash === `#${id}`) {
      if (section) section.open = true;
      document.getElementById(id)?.scrollIntoView({ block: "center" });
    }
    return () => section?.removeEventListener("toggle", onToggle);
  }, [id, params]);
  return <div ref={ref}>{children}</div>;
}
