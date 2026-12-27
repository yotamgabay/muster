"use client";
import { type ReactNode, useEffect, useRef } from "react";

/**
 * Opens the closed section around this part when the link's hash names it (such as /settings#historyDays), and brings
 * the element into view. Nothing else changes.
 */
export function OpenOnHash({ id, children }: { id: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.location.hash !== `#${id}`) return;
    const section = ref.current?.closest("details");
    if (section) section.open = true;
    document.getElementById(id)?.scrollIntoView({ block: "center" });
  }, [id]);
  return <div ref={ref}>{children}</div>;
}
