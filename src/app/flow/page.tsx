import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { Bar, FinishedTable, Legend, RangeSwitch, TextLink, WeeklyTrend } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { EpicsPanel } from "@/components/epics";
import { DemoNotice } from "@/components/shell-context";
import { reviewFrom, SourceMark } from "@/components/source";
import { TeamTabs } from "@/components/team-tabs";
import { Trends } from "@/components/trends";
import { Chip, Empty, headingClass, Info, Initials, Note } from "@/components/ui";
import { reviewStat } from "@/lib/brief";
import { formatDay } from "@/lib/dates";
import { listDirectory, listEpics, listEpicTickets, loadSnapshot } from "@/lib/db";
import { epicProgress } from "@/lib/epics";
import { LANG_COOKIE, parseLang } from "@/lib/lang";
import { memberName } from "@/lib/member-name";
import { issueFlows, memberStats, sizing, weeklyTrend } from "@/lib/metrics";
import { trend } from "@/lib/trends";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { dayText, finishedIn, lastDays, parseDays, partialNote, type Search, syncNote } from "./shared";

export const metadata: Metadata = { title: "Delivery times" };

/** The page's frame: one narrow column, the same as Standup. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex max-w-none! flex-1">
      <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
        <div className="empty:hidden">
          <DemoNotice />
        </div>
        {children}
      </div>
    </div>
  );
}

/** The title row: the heading and its source mark, a date line, and the actions on the right. */
function Head({ title, sub, actions }: { title: ReactNode; sub?: string; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="text-[30px] leading-[1.2] font-semibold tracking-[-0.015em]">{title}</h1>
        {sub && <p className="mt-1 text-[13px] font-medium text-dim">{sub}</p>}
      </div>
      {actions && <div className="ms-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>}
    </header>
  );
}

/** Delivery times: how long work took, per person and per week, in the v2 look. */
export default async function FlowPage({ searchParams }: { searchParams: Promise<Search> }) {
  const strings = parseLang((await cookies()).get(LANG_COOKIE)?.value) === "he" ? he : en;
  const t = strings.delivery;
  const src = strings.source;
  const locale = strings.today.fresh.locale;
  const days = parseDays((await searchParams).days);
  const s = loadSnapshot();
  const { start, end } = lastDays(days);
  const partial = partialNote(days, s.settings, t);
  const members = s.members.filter((m) => m.active).sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(s.members.map((m) => [m.id, memberName(m, s.members)]));
  const jiraNames = new Map(
    listDirectory()
      .filter((u) => u.source === "jira")
      .map((u): [string, string] => [u.id, u.name]),
  );
  const tabs = (
    <TeamTabs
      current="delivery"
      labels={{ list: strings.team.teamList, delivery: strings.team.delivery, presence: strings.team.presence }}
      navLabel={strings.team.views}
    />
  );
  const reviewsLink = <TextLink href="/reviews">{t.reviewsLink}</TextLink>;

  if (!members.length || !s.issues.length) {
    return (
      <Frame>
        <Head title={t.title} />
        {tabs}
        {!members.length ? (
          <Empty title={strings.standup.noOne}>
            <TextLink href="/team/manage">{strings.standup.addYourPeople}</TextLink>
          </Empty>
        ) : (
          <>
            <Empty title={t.noJiraYet}>
              <TextLink href="/settings">{strings.today.connectInSettings}</TextLink>
            </Empty>
            <p className="mt-4">{reviewsLink}</p>
          </>
        )}
      </Frame>
    );
  }
  const stats = new Map(memberStats(s, start, end).map((x) => [x.memberId, x]));
  const rows = members.flatMap((m) => {
    const st = stats.get(m.id);
    return st ? [{ m, st }] : [];
  });
  const max = Math.max(0, ...rows.map((r) => (r.st.dev.median ?? 0) + (r.st.review.median ?? 0)));
  const finished = finishedIn(issueFlows(s), start, end);
  const { unit } = sizing(s);
  const clock = new Date();
  const flows = issueFlows(s, clock);
  const recent = reviewStat(s, flows, clock);
  const sync = syncNote(s.settings, t);
  const review = reviewFrom(
    finished.filter((f) => members.some((m) => m.id === f.memberId)),
    "devDays",
    "reviewDays",
  );
  const epics = epicProgress(listEpics(), listEpicTickets(), new Date());
  const epicBlock = epics.length ? (
    <EpicsPanel rows={epics} t={t.epics} src={src} />
  ) : s.settings.epicsSynced ? (
    <Empty title={t.epics.noneRecent} />
  ) : (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Chip>{t.epics.sync}</Chip>
      <TextLink href="/settings">{strings.nav.settings}</TextLink>
    </div>
  );

  return (
    <Frame>
      <Head
        title={
          <>
            {t.title}
            <SourceMark from={review} labels={src} />
          </>
        }
        sub={t.sub(formatDay(start, undefined, locale), formatDay(end, undefined, locale))}
        actions={
          <>
            <RangeSwitch base="/flow" days={days} label={t.range} navLabel={t.rangeNav} />
            <DialogButton
              label={t.recent}
              title={t.recent}
              mark={<SourceMark from="jira" labels={src} />}
              variant="wide"
            >
              <p className="mb-3 text-sm text-dim">
                {finished.length > 20 ? t.latest(finished.length) : t.inRange(finished.length)}
              </p>
              {partial && <p className="mb-3 text-sm text-dim">{partial}</p>}
              {finished.length ? (
                <FinishedTable
                  flows={finished.slice(0, 20)}
                  names={names}
                  jiraNames={jiraNames}
                  unit={unit}
                  t={t}
                  src={src}
                  locale={locale}
                />
              ) : (
                <p className="text-dim">{t.nothing}</p>
              )}
            </DialogButton>
            <DialogButton label={t.measure} title={t.measure} variant="drawer">
              <p className="mb-3 max-w-[70ch]">{t.measureIntro}</p>
              <ul className="max-w-[70ch] list-disc space-y-1 ps-5">
                {t.measureRules.map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            </DialogButton>
          </>
        }
      />
      {tabs}
      <section aria-label="How the team is doing" className="grid gap-3">
        <Trends
          unit={unit}
          name={strings.trends.team}
          points={trend(s, flows, clock)}
          counts={recent ? { review: strings.trends.medianOf(recent.n) } : undefined}
          t={strings.trends}
          src={src}
        />
        {sync && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Note label={t.syncChip}>{sync}</Note>
            <TextLink href="/settings">{strings.nav.settings}</TextLink>
          </div>
        )}
      </section>
      {partial && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Note label={t.partialChip}>{partial}</Note>
          <TextLink href="/settings">{strings.nav.settings}</TextLink>
        </div>
      )}
      <div id="epics" className="grid min-w-0 gap-4">
        {epicBlock}
      </div>
      <section className="min-w-0 border-t border-line pt-4">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <h2 className={headingClass}>
            {t.personHeading}
            <SourceMark from={review} labels={src} />
          </h2>
          <Info label={t.measure}>{t.personInfo}</Info>
        </div>
        <Legend
          items={[
            ["size-3 rounded-sm bg-brand", t.dev],
            ["size-3 rounded-sm bg-review", t.review],
          ]}
        />
        <ul className="flex flex-col">
          {rows.map(({ m, st }) => {
            const label = names.get(m.id) ?? m.name;
            const text = t.bar(label, dayText(st.dev.median, t), dayText(st.review.median, t));
            return (
              <li
                key={m.id}
                className="grid gap-x-6 gap-y-3 border-t border-line py-4 md:grid-cols-[12rem_minmax(0,1fr)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Initials name={label} />
                  <Link
                    href={`/people/${m.id}?days=${days}`}
                    className="min-w-0 text-lg font-medium [overflow-wrap:anywhere] hover:underline"
                  >
                    {label}
                  </Link>
                </div>
                <div className="grid min-w-0 gap-2 tabular-nums">
                  <Bar
                    className="h-6"
                    max={max}
                    label={text}
                    segments={[
                      {
                        value: st.dev.median ?? 0,
                        color: "bg-brand",
                        title: t.devPart(label, dayText(st.dev.median, t), st.dev.n),
                      },
                      {
                        value: st.review.median ?? 0,
                        color: "bg-review",
                        title: t.reviewPart(label, dayText(st.review.median, t), st.review.n),
                      },
                    ]}
                  />
                  <dl className="flex flex-wrap gap-x-5 gap-y-1">
                    <div>
                      <dt className="sr-only">{t.dev}</dt>
                      <dd className="flex items-center gap-1.5 text-lg font-medium">
                        <span aria-hidden className="size-2.5 rounded-sm bg-brand" />
                        {dayText(st.dev.median, t)}
                      </dd>
                    </div>
                    <div>
                      <dt className="sr-only">{t.review}</dt>
                      <dd className="flex items-center gap-1.5 text-lg font-medium">
                        <span aria-hidden className="size-2.5 rounded-sm bg-review" />
                        {dayText(st.review.median, t)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-dim">{t.total}</dt>
                      <dd className="text-lg font-medium">{dayText(st.cycle.median, t)}</dd>
                    </div>
                  </dl>
                  {st.cycle.n > 0 && (
                    <p className="flex flex-wrap items-center gap-2 text-sm text-dim">
                      {t.p85(dayText(st.cycle.p85, t), st.cycle.n)}
                      {st.cycle.n < 5 && <Chip title={t.tooFew(st.cycle.n)}>{t.tooFewChip}</Chip>}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="min-w-0 border-t border-line pt-4">
        <h2 className={`mb-4 ${headingClass}`}>
          {t.weekly.title}
          <SourceMark from="jira" labels={src} />
        </h2>
        <WeeklyTrend points={weeklyTrend(s, start, end)} unit={unit} t={t.weekly} />
      </section>
      <p>{reviewsLink}</p>
    </Frame>
  );
}
