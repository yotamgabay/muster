import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { TextLink } from "@/components/charts";
import { TeamTabs } from "@/components/team-tabs";
import { buttonClass, Empty, PageHead, Panel } from "@/components/ui";
import { addDays, dayRange, formatDay, fromDay, isDay, toDay, today } from "@/lib/dates";
import { getMode, listPresence, loadSnapshot } from "@/lib/db";
import { hebrewHolidays } from "@/lib/hebrew-holidays";
import { LANG_COOKIE, parseLang } from "@/lib/lang";
import { memberName } from "@/lib/member-name";
import { isWorkingDay, presenceCounts } from "@/lib/metrics";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { Board, type Day } from "./board";

export const metadata: Metadata = { title: "Presence" };

export default async function PresencePage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const { month: raw } = await searchParams;
  const isHe = parseLang((await cookies()).get(LANG_COOKIE)?.value) === "he";
  const strings = isHe ? he : en;
  const w = strings.presencePage;
  const locale = isHe ? "he-IL" : "en-GB";
  const now = today();
  const month = typeof raw === "string" && isDay(`${raw}-01`) && raw >= "2000" && raw < "2100" ? raw : now.slice(0, 7);
  const first = `${month}-01`;
  const d = fromDay(first);
  const shift = (n: number) => toDay(new Date(d.getFullYear(), d.getMonth() + n, 1)).slice(0, 7);
  const last = addDays(`${shift(1)}-01`, -1);

  const snapshot = loadSnapshot();
  const mode = getMode();
  const members = snapshot.members
    .filter((m) => m.active)
    .map((m) => ({ id: m.id, name: memberName(m, snapshot.members) }));
  const holidays = new Map(snapshot.holidays.map((h) => [h.day, h.name]));
  // Labels only: the days off are already in the holidays above.
  const labels = new Map<string, string>(
    snapshot.settings.hebrewHolidays ? hebrewHolidays().flatMap((h) => (h.off ? [] : [[h.day, h.name] as const])) : [],
  );
  const days: Day[] = dayRange(first, last).map((day) => {
    const holiday = holidays.get(day) ?? null;
    return {
      day,
      num: Number(day.slice(8)),
      initial: formatDay(day, { weekday: "narrow" }, locale),
      long: formatDay(day, { weekday: "long", day: "numeric", month: "long" }, locale),
      working: isWorkingDay(snapshot, null, day),
      holiday,
      label: holiday === null ? (labels.get(day) ?? null) : null,
      today: day === now,
    };
  });
  const year = presenceCounts(snapshot, addDays(now, -364), now);
  const title = formatDay(first, { month: "long", year: "numeric" }, locale);
  const nav = (
    <nav aria-label={w.monthNav} className="flex gap-2">
      <Link href={`/presence?month=${shift(-1)}`} className={buttonClass.plain}>
        {w.previous}
      </Link>
      <Link href="/presence" className={buttonClass.plain}>
        {w.today}
      </Link>
      <Link href={`/presence?month=${shift(1)}`} className={buttonClass.plain}>
        {w.next}
      </Link>
    </nav>
  );
  const tabs = (
    <TeamTabs
      current="presence"
      labels={{ list: w.tabList, delivery: w.tabDelivery, presence: strings.team.presence }}
      navLabel={w.tabsLabel}
    />
  );

  // The board stays mounted when the month changes, so keyboard focus stays on Previous or Next.
  return (
    <div className="w-full max-w-[1180px] px-11 pt-7 pb-12 max-[900px]:px-4">
      {members.length ? (
        <Board
          key={mode}
          mode={mode}
          title={title}
          nav={nav}
          tabs={tabs}
          days={days}
          members={members}
          entries={listPresence(first, last)}
          year={year}
          today={now}
          words={w}
          presence={strings.presence}
          notMarked={strings.notMarked}
          locale={locale}
        />
      ) : (
        <>
          <PageHead title={w.title} sub={title} actions={nav} />
          {tabs}
          <Panel>
            <Empty title={w.emptyTitle}>
              <TextLink href="/team/manage">{w.addPeople}</TextLink>
            </Empty>
          </Panel>
        </>
      )}
    </div>
  );
}
