import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { Nav } from "@/components/nav";
import { ThemeSwitch } from "@/components/theme-switch";
import { getMode } from "@/lib/db";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";
import { RecorderBadge } from "./meetings/recorder-badge";

export const metadata: Metadata = {
  title: { default: "Muster", template: "%s · Muster" },
  description: "Presence, flow and sprint capacity for your team",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" className={GeistSans.variable} data-theme={theme === "system" ? undefined : theme}>
      <body>
        <div className="lg:grid lg:min-h-screen lg:grid-cols-[208px_minmax(0,1fr)]">
          <aside className="bg-side text-side-ink">
            <div className="flex flex-wrap items-center justify-between gap-y-2 p-4 lg:sticky lg:top-0 lg:h-screen lg:flex-col lg:flex-nowrap lg:items-stretch lg:justify-start lg:gap-y-0 lg:overflow-y-auto">
              <Link href="/" className="flex items-center gap-2 px-3 text-xl font-medium tracking-tight lg:mb-6">
                <svg aria-hidden viewBox="0 0 64 64" className="size-7">
                  <path
                    d="M10 54V20L32 40L54 20V54"
                    fill="none"
                    strokeWidth="9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="stroke-side-ink"
                  />
                  <circle cx="32" cy="14" r="7.5" className="fill-[#ff7a3c]" />
                </svg>
                Muster
              </Link>
              <Nav />
              <div className="contents lg:mt-auto lg:block">
                <RecorderBadge />
                <ThemeSwitch initial={theme} />
              </div>
            </div>
          </aside>
          <main className="mx-auto w-full max-w-[1320px] min-w-0 px-4 py-6 sm:px-8 sm:py-10">
            {getMode() === "demo" && (
              <p className="mb-6 rounded-md bg-sunk px-3 py-2 text-sm">
                You’re looking at a sample team.{" "}
                <Link href="/settings" className="font-medium underline underline-offset-2">
                  Switch to your own data
                </Link>
              </p>
            )}
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
