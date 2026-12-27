import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { Nav, SettingsLink } from "@/components/nav";
import { Palette } from "@/components/palette";
import { SampleLinkDialog } from "@/components/sample-link";
import { ShellProvider } from "@/components/shell-context";
import { ThemeSwitch } from "@/components/theme-switch";
import { UpdateNotice } from "@/components/update";
import { getMode, getSettings, listDirectory, listIssues, listMembers } from "@/lib/db";
import { listMeetings } from "@/lib/meetings/store";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { findTickets } from "@/lib/tickets";
import "./globals.css";
import { RecorderBadge } from "./meetings/recorder-badge";
import { dirOf, shown } from "./meetings/shared";

export const metadata: Metadata = {
  title: { default: "Muster", template: "%s · Muster" },
  description: "Presence, flow and sprint capacity for your team",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  const meetings = listMeetings();
  const recent = meetings.slice(0, 3);
  const members = listMembers().map((m) => ({ id: m.id, name: m.name, role: m.role, active: m.active }));
  const team = [...listMembers()].sort((a, b) => a.id - b.id).map((m) => m.name);
  const palette = meetings.map((m) => ({ id: m.id, title: m.title, day: m.day }));
  const tickets = findTickets(listIssues(), getSettings(), listMembers(), listDirectory());
  return (
    <html lang="en" className={GeistSans.variable} data-theme={theme === "system" ? undefined : theme}>
      <body>
        <ShellProvider demo={getMode() === "demo"} team={team}>
          <SampleLinkDialog />
          <div className="lg:grid lg:min-h-screen lg:grid-cols-[224px_minmax(0,1fr)]">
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
                    <circle cx="32" cy="14" r="7.5" className="fill-spark" />
                  </svg>
                  Muster
                </Link>
                <div className="w-full lg:mb-4">
                  <Palette members={members} meetings={palette} tickets={tickets} />
                </div>
                <Nav />
                {recent.length > 0 && (
                  <section aria-label="Recent meetings" className="hidden lg:mt-6 lg:block">
                    <h2 className="px-3 pb-1 text-xs font-semibold text-side-dim">Recent meetings</h2>
                    <ul>
                      {recent.map((m) => (
                        <li key={m.id}>
                          <Link
                            href={`/meetings/${m.id}`}
                            className="block rounded-lg px-3 py-1 text-left text-sm text-side-dim hover:bg-side-raised hover:text-side-ink"
                          >
                            <bdi dir={dirOf(m.title)} className="block break-words text-left">
                              {shown(m.title)}
                            </bdi>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                <div className="contents lg:mt-auto lg:block">
                  <RecorderBadge />
                  <UpdateNotice />
                  <SettingsLink />
                  <ThemeSwitch initial={theme} />
                </div>
              </div>
            </aside>
            <main className="flex min-w-0 flex-col px-4 pb-8 sm:px-6">{children}</main>
          </div>
        </ShellProvider>
      </body>
    </html>
  );
}
