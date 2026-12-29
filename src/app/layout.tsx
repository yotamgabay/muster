import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans, IBM_Plex_Sans_Hebrew } from "next/font/google";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { AskPanel } from "@/components/ask-panel";
import { Listening } from "@/components/listening";
import { MonkeyProvider } from "@/components/monkey";
import { Nav, SettingsLink } from "@/components/nav";
import { Palette } from "@/components/palette";
import { SampleLinkDialog } from "@/components/sample-link";
import { ShellProvider } from "@/components/shell-context";
import { ThemeSwitch } from "@/components/theme-switch";
import { UpdateNotice } from "@/components/update";
import { getMode, getSettings, listDirectory, listIssues, listMembers, listSprints } from "@/lib/db";
import { listMeetings } from "@/lib/meetings/store";
import { cheerFor } from "@/lib/monkey";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { findTickets } from "@/lib/tickets";
import "./globals.css";
import { RecorderBadge } from "./meetings/recorder-badge";

const plex = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  variable: "--font-plex",
  adjustFontFallback: false,
});
const plexHebrew = IBM_Plex_Sans_Hebrew({
  subsets: ["hebrew"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-he",
});

export const metadata: Metadata = {
  title: { default: "Troop", template: "%s · Troop" },
  description: "Presence, flow and sprint progress for your team",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const meetings = listMeetings();
  const members = listMembers().map((m) => ({ id: m.id, name: m.name, role: m.role, active: m.active }));
  const team = [...listMembers()].sort((a, b) => a.id - b.id).map((m) => m.name);
  const palette = meetings.map((m) => ({ id: m.id, title: m.title, day: m.day }));
  const settings = getSettings();
  const tickets = findTickets(listIssues(), settings, listMembers(), listDirectory());
  // How far back history is kept, and how far both syncs reached: "Since" in Ask Shlomi says which days are missing.
  const reach = {
    historyDays: settings.historyDays,
    synced: Math.min(
      settings.jiraSyncedDays ?? settings.historyDays,
      settings.githubSyncedDays ?? settings.historyDays,
    ),
  };
  return (
    <html
      lang="en"
      className={`${plex.variable} ${plexHebrew.variable}`}
      data-theme={theme === "system" ? undefined : theme}
    >
      <body>
        <MonkeyProvider cheer={cheerFor(listSprints(), new Date())}>
          <ShellProvider demo={getMode() === "demo"} team={team}>
            <SampleLinkDialog />
            <AskPanel members={members} meetings={palette} tickets={tickets} reach={reach} />
            <header data-topbar className="bg-side text-side-ink lg:sticky lg:top-0 z-30">
              <div className="flex flex-wrap items-center gap-x-3 min-h-14 px-4 sm:px-6">
                <Link
                  href="/"
                  aria-label="troop, Today"
                  className="py-2 text-[22px] font-semibold tracking-tight text-side-ink lg:py-0"
                >
                  troop<span>.</span>
                </Link>
                <Nav />
                <div className="ml-auto flex flex-wrap items-center justify-end gap-x-1.5 gap-y-2 sm:gap-x-3">
                  <RecorderBadge />
                  <Listening demo={getMode() === "demo"} />
                  <UpdateNotice />
                  <Palette members={members} meetings={palette} tickets={tickets} />
                  <SettingsLink />
                  <ThemeSwitch initial={theme} />
                </div>
              </div>
            </header>
            <main className="flex min-w-0 flex-col px-4 pb-10 sm:px-6">{children}</main>
          </ShellProvider>
        </MonkeyProvider>
      </body>
    </html>
  );
}
