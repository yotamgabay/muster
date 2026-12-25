import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import Link from "next/link";
import type { ReactNode } from "react";
import { Nav } from "@/components/nav";
import { getMode } from "@/lib/db";
import "./globals.css";

export const metadata: Metadata = { title: { default: "Muster", template: "%s · Muster" }, description: "Presence, flow and sprint capacity for your team" };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body>
        <div className="lg:grid lg:min-h-screen lg:grid-cols-[208px_minmax(0,1fr)]">
          <aside className="border-b border-line p-4 lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
            <Link href="/" className="mb-3 flex items-center gap-2 px-3 text-xl font-medium tracking-tight lg:mb-6">
              <svg aria-hidden viewBox="0 0 20 20" className="size-5"><g className="fill-ink"><rect y="0" width="5" height="5" rx="1" /><rect x="7.5" width="5" height="5" rx="1" /><rect y="7.5" width="5" height="5" rx="1" /><rect x="7.5" y="7.5" width="5" height="5" rx="1" /><rect x="15" y="7.5" width="5" height="5" rx="1" /><rect y="15" width="5" height="5" rx="1" /><rect x="7.5" y="15" width="5" height="5" rx="1" /><rect x="15" y="15" width="5" height="5" rx="1" /></g><rect x="15" width="5" height="5" rx="1" className="fill-accent" /></svg>
              Muster
            </Link>
            <Nav />
          </aside>
          <main className="mx-auto w-full max-w-[1320px] min-w-0 px-4 py-6 sm:px-8 sm:py-8">
            {getMode() === "demo" && (
              <p className="mb-6 rounded-md bg-sunk px-3 py-2 text-sm">
                You’re looking at a sample team. <Link href="/settings" className="font-medium underline underline-offset-2">Switch to your own data</Link>
              </p>
            )}
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
