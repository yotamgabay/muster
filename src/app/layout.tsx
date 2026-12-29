import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans, IBM_Plex_Sans_Hebrew } from "next/font/google";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { AskPanel } from "@/components/ask-panel";
import { LanguageSwitch } from "@/components/lang-switch";
import { Listening } from "@/components/listening";
import { MonkeyProvider } from "@/components/monkey";
import { Nav } from "@/components/nav";
import { Palette } from "@/components/palette";
import { SampleLinkDialog } from "@/components/sample-link";
import { ShellProvider } from "@/components/shell-context";
import { SidebarTeam } from "@/components/sidebar-team";
import { StringsProvider } from "@/components/strings";
import { ThemeSwitch } from "@/components/theme-switch";
import { UpdateNotice } from "@/components/update";
import { today } from "@/lib/dates";
import { getMode, getSettings, listDirectory, listIssues, listMembers, listPresence, listSprints } from "@/lib/db";
import { LANG_COOKIE, langDir, parseLang } from "@/lib/lang";
import { listMeetings } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { cheerFor } from "@/lib/monkey";
import { shortNames } from "@/lib/names";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { findTickets } from "@/lib/tickets";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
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
  const lang = parseLang(jar.get(LANG_COOKIE)?.value);
  const t = lang === "he" ? he : en;
  const meetings = listMeetings();
  const everyone = listMembers();
  const members = everyone.map((m) => ({ id: m.id, name: m.name, role: m.role, active: m.active }));
  const team = [...everyone].sort((a, b) => a.id - b.id).map((m) => m.name);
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
  // Today's team for the sidebar: active people, each with today's status. Demo mode lists nobody.
  const now = today();
  const mode = getMode();
  const status = new Map(listPresence(now, now).map((p) => [p.memberId, p.status]));
  const active = everyone.filter((m) => m.active);
  const names = active.map((m) => memberName(m, everyone));
  const shorts = shortNames(names);
  const people =
    mode === "demo"
      ? []
      : active.map((m, i) => ({
          id: m.id,
          name: names[i] ?? m.name,
          short: shorts[i] ?? m.name,
          status: status.get(m.id) ?? null,
        }));
  return (
    <html
      lang={lang}
      dir={langDir(lang)}
      className={`${plex.variable} ${plexHebrew.variable}`}
      data-theme={theme === "system" ? undefined : theme}
    >
      <body>
        <StringsProvider lang={lang}>
          <MonkeyProvider cheer={cheerFor(listSprints(), new Date())}>
            <ShellProvider demo={mode === "demo"} team={team}>
              <SampleLinkDialog />
              <AskPanel members={members} meetings={palette} tickets={tickets} reach={reach} />
              <div className="flex min-h-dvh flex-col min-[901px]:flex-row">
                <aside
                  data-sidebar
                  className="bg-side z-30 flex shrink-0 flex-col gap-5 px-2 pt-5 pb-4 min-[901px]:sticky min-[901px]:top-0 min-[901px]:h-dvh min-[901px]:w-[216px] [@media(max-height:620px)]:static [@media(max-height:620px)]:h-auto"
                >
                  <Link
                    href="/"
                    aria-label={t.home}
                    dir="ltr"
                    className="px-2.5 text-[22px] font-semibold tracking-[-0.03em] text-side-ink"
                  >
                    troop<span>.</span>
                  </Link>
                  <Nav
                    badge={<RecorderBadge />}
                    ask={<Palette members={members} meetings={palette} tickets={tickets} />}
                  />
                  <SidebarTeam people={people} />
                  <div className="mt-auto flex flex-col gap-2">
                    <Listening demo={mode === "demo"} />
                    <UpdateNotice />
                    <div className="flex items-center justify-between gap-1">
                      <ThemeSwitch initial={theme} />
                      <LanguageSwitch lang={lang} />
                    </div>
                  </div>
                </aside>
                {/* Screens are still English: they stay left to right until each is rebuilt with its own strings. */}
                <main className="flex min-w-0 flex-1 flex-col px-4 pb-10 sm:px-6" dir="ltr" lang="en">
                  {children}
                </main>
              </div>
            </ShellProvider>
          </MonkeyProvider>
        </StringsProvider>
      </body>
    </html>
  );
}
