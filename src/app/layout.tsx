import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans, IBM_Plex_Sans_Hebrew } from "next/font/google";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitch } from "@/components/lang-switch";
import { Listening } from "@/components/listening";
import { MainFrame } from "@/components/main-frame";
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
import {
  getMode,
  getSettings,
  listDirectory,
  listIssues,
  listMembers,
  listPresence,
  listPullActivity,
  listSprints,
  loadSnapshot,
} from "@/lib/db";
import { LANG_COOKIE, langDir, parseLang } from "@/lib/lang";
import { libraryRows, listMeetings, listPoints } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { cheerFor } from "@/lib/monkey";
import { shortNames } from "@/lib/names";
import { reviewQueue } from "@/lib/review-queue";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { findTickets } from "@/lib/tickets";
import { todayItems } from "@/lib/today";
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
  // Today's team for the sidebar: active people, each with today's status. Demo mode lists nobody.
  const now = today();
  const mode = getMode();
  const status = new Map(listPresence(now, now).map((p) => [p.memberId, p.status]));
  const active = everyone.filter((m) => m.active);
  const names = active.map((m) => memberName(m, everyone));
  const shorts = shortNames(names);
  // Live data has no call state yet. The sample team shows one person in a call: the first in the office or remote.
  const demoCall =
    mode === "demo"
      ? active.find((m) => {
          const st = status.get(m.id);
          return st === "office" || st === "remote";
        })?.id
      : undefined;
  const people = active.map((m, i) => ({
    id: m.id,
    name: names[i] ?? m.name,
    short: shorts[i] ?? m.name,
    status: status.get(m.id) ?? null,
    inCall: m.id === demoCall,
  }));
  // The counts beside Today and Reviews: the same lists those pages show.
  const snapshot = loadSnapshot();
  const activity = listPullActivity();
  const todayCount = todayItems(
    snapshot,
    activity,
    libraryRows(),
    listPoints,
    snapshot.settings.todaySnooze,
    new Date(),
  ).length;
  const reviewCount = reviewQueue(snapshot, activity, new Date()).length;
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
              <div className="flex min-h-dvh flex-col min-[901px]:flex-row">
                <aside
                  data-sidebar
                  className="bg-side z-30 flex shrink-0 flex-col gap-5 px-3 pt-5 pb-4min-[901px]:sticky min-[901px]:top-0 min-[901px]:h-dvh min-[901px]:w-[216px] [@media(max-height:620px)]:static [@media(max-height:620px)]:h-auto"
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
                    counts={{ today: todayCount, reviews: reviewCount }}
                  />
                  <SidebarTeam people={people} />
                  <div className="mt-auto flex flex-col gap-2">
                    <Listening demo={mode === "demo"} />
                    <UpdateNotice />
                    <div className="flex flex-col gap-0.5">
                      <ThemeSwitch initial={theme} />
                      <LanguageSwitch lang={lang} />
                    </div>
                  </div>
                </aside>
                <MainFrame>{children}</MainFrame>
              </div>
            </ShellProvider>
          </MonkeyProvider>
        </StringsProvider>
      </body>
    </html>
  );
}
