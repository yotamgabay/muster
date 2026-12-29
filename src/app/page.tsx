import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { TextLink } from "@/components/charts";
import { DemoNotice } from "@/components/shell-context";
import { buttonClass, Empty, PageHead } from "@/components/ui";
import { headcount, teamGroups, todayText, workItems } from "@/lib/brief";
import { dayRange, toDay } from "@/lib/dates";
import { connectedSources, lastGoodSyncs, lastSyncs, listPullActivity, loadSnapshot } from "@/lib/db";
import { freshness } from "@/lib/freshness";
import { LANG_COOKIE, type Lang, parseLang } from "@/lib/lang";
import { libraryRows, listPoints, searchLines } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { isWorkingDay, loginKey, sizing } from "@/lib/metrics";
import { planSprint } from "@/lib/planner";
import { ticketLinks } from "@/lib/tickets";
import {
  doingNow,
  lastChecks,
  newestMention,
  type PullItem,
  sprintPace,
  stageDays,
  standing,
  type TaskItem,
  type TodayItem,
  todayItems,
} from "@/lib/today";
import type { Snapshot } from "@/lib/types";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { speakerName } from "./meetings/library-data";
import { CopyButton } from "./standup/copy";
import { SyncLine } from "./sync-line";
import { type ListRow, PullDetail, type Said, TaskDetail, TodayList } from "./today";

export const metadata: Metadata = { title: "Today" };

/** The text behind Copy, in the page's language. */
function copyText(s: Snapshot, clock: Date, lang: Lang): string {
  const now = toDay(clock);
  const words = lang === "he" ? he.today : en.today;
  const count = headcount(s, now);
  const groups = teamGroups(s, now);
  const active = s.sprints.find((x) => x.state === "active" && x.endAt);
  const due = active?.endAt ? toDay(new Date(active.endAt)) : now;
  // An overrunning sprint is planned for today only.
  const overrunning = due < now;
  const end = overrunning ? now : due;
  const plan = active && s.issues.length > 0 ? planSprint(s, { start: now, end, sprintId: active.id }) : null;
  const left = plan && !overrunning ? dayRange(now, end).filter((d) => isWorkingDay(s, null, d)).length : 0;
  const sprint = plan && active ? { name: active.name, plan, left, unit: sizing(s).unit } : null;
  return todayText(
    now,
    count,
    sprint,
    workItems(s, clock),
    groups,
    words.text,
    lang === "he" ? "he-IL" : "en-GB",
    words.duration,
  );
}

/** Task rows: blocked or slow. */
const isTask = (item: TodayItem): item is TaskItem => item.kind === "blocked" || item.kind === "slow";
/** Pull request rows: review, failing or ready. */
const isPull = (item: TodayItem): item is PullItem =>
  item.kind === "review" || item.kind === "failing" || item.kind === "ready";

export default async function TodayPage({ searchParams }: { searchParams?: Promise<{ item?: string }> }) {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const strings = lang === "he" ? he : en;
  const t = strings.today;
  const s = loadSnapshot();
  const members = s.members.filter((m) => m.active);
  if (!members.length) {
    return (
      <div className="px-4 pb-10 sm:px-6">
        <PageHead title={t.welcome} />
        <Empty title={t.startWith}>
          <div className="flex flex-wrap justify-center gap-4">
            <TextLink href="/settings">{t.connectJira}</TextLink>
            <TextLink href="/team/manage">{t.addByHand}</TextLink>
          </div>
        </Empty>
      </div>
    );
  }
  const picked = (await searchParams)?.item;
  const clock = new Date();
  const locale = lang === "he" ? "he-IL" : "en-GB";
  const activity = listPullActivity();
  const meetings = libraryRows();
  const items = todayItems(s, activity, meetings, listPoints, s.settings.todaySnooze, clock);
  const openable: TodayItem[] = items.filter((x) => x.kind !== "meeting");
  const selected = openable.find((x) => x.id === picked) ?? openable[0];
  const fresh = freshness(connectedSources(), lastSyncs(), lastGoodSyncs(), clock, t.fresh);
  const pace = s.issues.length > 0 ? sprintPace(s, clock) : null;

  const names = new Map(members.map((m) => [m.id, memberName(m, s.members)]));
  const logins = new Map(
    members.flatMap((m) => (m.githubLogin ? [[loginKey(m.githubLogin), memberName(m, s.members)] as const] : [])),
  );
  const person = (login: string) => logins.get(loginKey(login)) ?? login;
  const byPull = new Map(activity.map((a) => [a.pullId, a]));

  /** Who is asked to review: the first approver when ready, else whoever still has a request open. */
  const reviewerOf = (item: TodayItem) => {
    if (item.kind !== "review" && item.kind !== "failing" && item.kind !== "ready") return null;
    const a = byPull.get(item.pull.id);
    const login =
      item.kind === "ready" ? standing(item.pull, a).approvers[0] : a?.requests.find((r) => !r.removedAt)?.reviewer;
    return login ? person(login) : null;
  };

  const row = (item: TodayItem): ListRow => {
    if (isTask(item)) {
      const time = t.duration(item.days);
      const who = item.memberId === null ? null : (names.get(item.memberId) ?? null);
      const sub = item.kind === "blocked" ? t.stuck(time) : t.slow(time);
      return { item, title: item.issue.summary, sub, tone: "warn", who };
    }
    if (!isPull(item)) {
      const me = s.settings.me?.name || t.you;
      return { item, title: t.toCheck(item.count), sub: item.title, tone: "mut", who: me };
    }
    const sub =
      item.kind === "ready"
        ? t.ready
        : item.kind === "failing"
          ? t.checksFailing
          : t.waiting(t.duration(item.days ?? 0), reviewerOf(item));
    const tone = item.kind === "ready" ? "ok" : "warn";
    return { item, title: item.pull.title, sub, tone, who: person(item.pull.author) };
  };
  const rows = items.map(row);

  const said = (key: string | null): Said | null => {
    if (!key) return null;
    const ids = meetings.filter((m) => m.kind !== "oneonone").map((m) => m.id);
    // -1: every line with the key, so a longer key such as WEB-12 cannot crowd out WEB-1.
    const hit = newestMention(searchLines(key, -1, ids), key);
    if (!hit) return null;
    const { meetingId, n, at, text, who, title } = hit;
    return { meetingId, n, at, text, speaker: speakerName(who, strings), meeting: title };
  };

  const detail = () => {
    if (!selected) return null;
    const links = ticketLinks(s.issues);
    if (isTask(selected)) {
      const who = (selected.memberId === null ? null : names.get(selected.memberId)) ?? t.noOwner;
      return (
        <TaskDetail
          item={selected}
          t={t}
          who={who}
          stages={stageDays(s, selected.issue.key, clock)}
          said={said(selected.issue.key)}
          links={links}
        />
      );
    }
    if (!isPull(selected)) return null;
    const { tone, sub } = row(selected);
    const a = byPull.get(selected.pull.id);
    return (
      <PullDetail
        item={selected}
        t={t}
        why={sub}
        tone={tone}
        author={person(selected.pull.author)}
        reviewer={reviewerOf(selected)}
        checks={lastChecks(a)}
        approvers={standing(selected.pull, a).approvers.map(person)}
        said={said(selected.pull.issueKey)}
        links={links}
      />
    );
  };

  return (
    <div className="flex max-w-none! flex-1 max-[900px]:flex-col">
      <TodayList
        t={t}
        locale={locale}
        presence={strings.presence}
        actions={
          <>
            <CopyButton
              key={lang}
              text={copyText(s, clock, lang)}
              label={t.copy}
              done={t.copied}
              failed={t.noCopy}
              className="px-2.5! text-sm"
            />
            {s.issues.length > 0 && (
              <Link href="/standup" className={`${buttonClass.plain} px-2.5! text-sm`}>
                {t.startStandup}
              </Link>
            )}
          </>
        }
        notice={
          <div className="px-5 pt-4 empty:hidden">
            {fresh && <SyncLine updated={fresh.updated} failed={fresh.failed} />}
            <DemoNotice />
          </div>
        }
        pace={pace}
        empty={
          <div className="mx-5 mb-3.5 border-b border-line pb-[18px] text-sm">
            {s.issues.length > 0 ? (
              <>
                <p className="font-medium">{t.noSprint}</p>
                <p className="text-dim">{t.startInJira}</p>
              </>
            ) : (
              <>
                <p className="font-medium">{t.noJira}</p>
                <TextLink href="/settings">{t.connectInSettings}</TextLink>
              </>
            )}
          </div>
        }
        rows={rows}
        selected={selected?.id ?? null}
        people={doingNow(s, clock)}
      />
      <div className="min-w-0 flex-1">
        <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
          {detail()}
        </div>
      </div>
    </div>
  );
}
