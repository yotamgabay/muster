"use client";
import { usePathname } from "next/navigation";
import type { PropsWithChildren } from "react";

/**
 * The page's main area. Screens that are not translated yet are still English, so they stay left to right until each is
 * rebuilt with its own strings. The meetings library is rebuilt: it follows the page's language and has its own spacing.
 */
export function MainFrame({ children }: PropsWithChildren) {
  const rebuilt = usePathname() === "/meetings";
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
