"use client";
import { usePathname } from "next/navigation";
import type { PropsWithChildren } from "react";

/**
 * The page's main area. Screens that are not translated yet are still English, so they stay left to right until each is
 * rebuilt with its own strings. Today, Standup, the meetings library, Reviews, Team, Delivery times, Presence, Knowledge,
 * Ask and Settings are rebuilt: they follow the page's language and have their own spacing. The review figures under
 * /reviews/figures, and
 * /team/manage, are not yet.
 */
export function MainFrame({ children }: PropsWithChildren) {
  const path = usePathname();
  const rebuilt = [
    "/",
    "/standup",
    "/meetings",
    "/reviews",
    "/team",
    "/flow",
    "/presence",
    "/knowledge",
    "/ask",
    "/settings",
  ].includes(path);
  return (
    <main
      className={`flex min-w-0 flex-1 flex-col${rebuilt ? "" : " px-4 pb-10 sm:px-6"}`}
      dir={rebuilt ? undefined : "ltr"}
      lang={rebuilt ? undefined : "en"}
    >
      {children}
    </main>
  );
}
