import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Nav } from "@/components/nav";
import { getMode } from "@/lib/db";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Muster", template: "%s · Muster" },
  description: "Presence, flow and sprint capacity for your team",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body>
        <div className="lg:grid lg:min-h-screen lg:grid-cols-[208px_minmax(0,1fr)]">
          <aside className="border-b border-line p-4 lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
            <Link href="/" className="mb-3 flex items-center gap-2 px-3 text-xl font-medium tracking-tight lg:mb-6">
              <svg aria-hidden viewBox="0 0 64 64" className="size-7">
                <path
                  d="M10 54V20L32 40L54 20V54"
                  fill="none"
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="stroke-ink"
                />
                <circle cx="32" cy="14" r="7.5" className="fill-accent" />
              </svg>
              Muster
            </Link>
            <Nav />
          </aside>
          <main className="mx-auto w-full max-w-[1320px] min-w-0 px-4 py-6 sm:px-8 sm:py-8">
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
