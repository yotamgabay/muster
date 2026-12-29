import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import {
  Bar,
  FinishedTable,
  IssueLink,
  Legend,
  RangeSwitch,
  SizeChart,
  TextLink,
  WeeklyTrend,
} from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { ReviewPanel } from "@/components/reviews";
import { type From, reviewFrom, SourceMark } from "@/components/source";
import { DemoNotice } from "@/components/shell-context";
import { TicketText } from "@/components/ticket-text";
import { Trends } from "@/components/trends";
import {
  Chip,
  Empty,
  Figure,
  figureClass,
  Info,
  Initials,
  Note,
  Panel,
  PRESENCE_META,
  PresenceTag,
} from "@/components/ui";
import { talkingPoints } from "@/lib/brief";
import { formatDay, today } from "@/lib/dates";
import {
  connectedSources,
  getMode,
  listDirectory,
  listMembers,
  listNotes,
  listPullActivity,
  loadSnapshot,
} from "@/lib/db";
import { LANG_COOKIE, parseLang } from "@/lib/lang";
import { memberName } from "@/lib/member-name";
import {
  dist,
  isAuthor,
  issueFlows,
  isWorkingDay,
  memberStats,
  presenceCounts,
  sizeTable,
  sizing,
  weeklyTrend,
  workingDaysBetween,
} from "@/lib/metrics";
import { closedCoverageOf, coverageOf, reviewFigures, reviewPeriods } from "@/lib/reviews";
import { ticketLinks } from "@/lib/tickets";
import { trend } from "@/lib/trends";
import { type Dist, PRESENCE, type PullRequest } from "@/lib/types";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import {
  dayText,
  finishedIn,
  lastDays,
  median,
  parseDays,
  partialNote,
  type Search,
  syncNote,
} from "../../flow/shared";
import { Notes } from "./notes";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Search> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const members = listMembers();
  const found = members.find((m) => String(m.id) === id);
  return { title: found ? memberName(found, members) : "Person" };
}

export default async function PersonPage({ params, searchParams }: Props) {
  const { id } = await params;
  const strings = parseLang((await cookies()).get(LANG_COOKIE)?.value) === "he" ? he : en;
  const t = strings.person;
  const d = strings.delivery;
  const src = strings.source;
  const locale = strings.today.fresh.locale;
  // Days and dates in the page's language: the same numbers as formatDays and formatDay, in its words.
  const dur = (n: number | null) => dayText(n, d);
  const inWords = (n: number) => (n < 0.75 ? t.figures.lessThanDay : t.figures.dayCount(Math.round(n)));
  const days = parseDays((await searchParams).days);
  const loaded = loadSnapshot();
  const member = loaded.members.find((m) => String(m.id) === id);
  if (!member) notFound();
  const name = memberName(member, loaded.members);
  // include this person in the statistics even when they are no longer active
  const s = { ...loaded, members: loaded.members.map((m) => (m === member ? { ...m, active: true } : m)) };
  const { start, end } = lastDays(days);
  const partial = partialNote(days, s.settings, d);
  // The same connection test as Settings and Reviews. Sample data always shows;
  // otherwise stored GitHub data counts only while GitHub is connected.
  const mode = getMode();
  const githubConnected = connectedSources().includes("github");
  const showGithub = mode === "demo" || githubConnected;
  const activity = showGithub ? listPullActivity() : [];
  const all = memberStats(s, start, end, new Date(), activity);
  const me = all.find((x) => x.memberId === member.id);
  const teamIds = new Set(all.map((x) => x.memberId));
  const flows = issueFlows(s);
  const teamDone = finishedIn(flows, start, end).filter((f) => f.memberId !== null && teamIds.has(f.memberId));
  const mine = teamDone.filter((f) => f.memberId === member.id);
  const presence = presenceCounts(s, start, end).find((p) => p.memberId === member.id);
  if (!me || !presence) notFound();
  const sizes = sizeTable(s, start, end, member.id);
  const now = today();
  const status = s.presence.find((p) => p.memberId === member.id && p.day === now)?.status ?? null;
  // On a day off nobody is due in, so only a real mark is worth showing.
  const showToday = status !== null || isWorkingDay(s, null, now);
  const directory = listDirectory();
  const jiraName =
    directory.find((u) => u.source === "jira" && u.id === member.jiraAccountId)?.name ?? member.jiraAccountId;
  const site = s.settings.jiraSite;
  // Sample logins can be real people's accounts, so on the sample team they are shown as plain text.
  const sample = mode === "demo";
  const githubLink = githubConnected ? t.empty.syncGithub : t.empty.connectGithub;
  const range = t.figures.range(formatDay(start, undefined, locale), formatDay(end, undefined, locale));
  const noun = (key: string) => (key === "firstReview" ? t.figures.reviewed : t.figures.timed);

  // Each figure says GitHub only when a linked pull request gave it a number, from the team's tickets it is compared with.
  const mineReview = reviewFrom(mine, "devDays", "reviewDays");
  const unread = (me.mergedPulls ?? 0) - me.readPulls;
  const unreadNote = unread > 0 ? t.figures.unread(unread, me.mergedPulls ?? 0) : "";
  const durations: { key: string; label: string; d: Dist; team: number | null; from: From }[] = (
    [
      ["dev", "devDays", me.dev, reviewFrom(teamDone, "devDays")],
      ["review", "reviewDays", me.review, reviewFrom(teamDone, "reviewDays")],
      ["cycle", "cycleDays", me.cycle, "jira"],
    ] as const
  ).map(([key, k, d, from]) => ({
    key,
    label: t.durations[key],
    d,
    team: dist(teamDone.map((f) => f[k])).median,
    from,
  }));
  const firstReviewTeam = median(all.map((x) => x.firstReview.median));
  durations.push({
    key: "firstReview",
    label: t.durations.firstReview,
    d: me.firstReview,
    team: firstReviewTeam,
    from: "github",
  });
  const num = (n: number | null, digits = 0) => (n === null ? "–" : n.toFixed(digits));
  const sz = sizing(s);
  // Counting tickets, the two size rows would only repeat "Finished tickets".
  const sizeRows =
    sz.unit === "tickets"
      ? []
      : ([
          [
            t.output.estimated,
            num(me.donePoints, Number.isInteger(me.donePoints) ? 0 : 1),
            num(median(all.map((x) => x.donePoints)), 1),
            "",
            "jira",
          ],
          [
            t.output.perDay,
            num(me.pointsPerDay, 2),
            num(median(all.map((x) => x.pointsPerDay)), 2),
            t.figures.availableDays(me.availableDays),
            "jira",
          ],
        ] as const);
  const counts = [
    [t.output.tickets, num(me.doneIssues), num(median(all.map((x) => x.doneIssues)), 1), "", "jira"],
    ...sizeRows,
    [
      t.output.merged,
      num(showGithub ? me.mergedPulls : null),
      num(median(all.map((x) => x.mergedPulls)), 1),
      "",
      "github",
    ],
    [
      t.output.pullSize,
      num(showGithub ? me.medianPullSize : null),
      num(median(all.map((x) => x.medianPullSize))),
      t.output.lines,
      "github",
    ],
  ] as const;
  const total = PRESENCE.reduce((n, p) => n + presence.counts[p], presence.unmarked);
  const segments = [
    ...PRESENCE.map((p) => ({ label: strings.presence[p], n: presence.counts[p], color: PRESENCE_META[p].bg })),
    { label: t.actions.notMarked, n: presence.unmarked, color: "border border-dim" },
  ].filter((x) => x.n > 0);
  const hasWork = s.issues.length > 0;
  // Without a Jira account the person's Jira figures are unknown, not zero.
  const linked = !!member.jiraAccountId;
  // The in-progress age bars share one scale: the longest time under way fills its bar. Blocked work has no bar.
  const oldest = Math.max(0, ...me.inProgress.flatMap((f) => (f.blockedSince ? [] : [f.ageDays ?? 0])));
  const points = talkingPoints(s, member.id, new Date(), strings);
  const links = ticketLinks(s.issues);
  // GitHub review figures: the period against the earlier one. Activity is read once; each period is counted once.
  const periods = reviewPeriods(s, new Date());
  const reviewNow = activity.length ? reviewFigures(s, activity, periods.start, periods.end) : [];
  const reviewBefore =
    activity.length && periods.comparable ? reviewFigures(s, activity, periods.before.start, periods.before.end) : null;
  const reviewMine = reviewNow.find((x) => x.memberId === member.id);
  const reviewPrev = reviewBefore?.find((x) => x.memberId === member.id) ?? null;
  // Each group of pull requests says where its own figures are unread, now and in the earlier period.
  const own = (p: PullRequest) => isAuthor(member, p);
  const others = (p: PullRequest) => !isAuthor(member, p);
  const mineUnread = coverageOf(s, activity, periods.start, periods.end, own);
  const mineClosedUnread = closedCoverageOf(s, activity, periods.start, periods.end, own);
  const othersUnread = coverageOf(s, activity, periods.start, periods.end, others);
  const earlierMineUnread = coverageOf(s, activity, periods.before.start, periods.before.end, own);
  const earlierMineClosedUnread = closedCoverageOf(s, activity, periods.before.start, periods.before.end, own);
  const earlierOthersUnread = coverageOf(s, activity, periods.before.start, periods.before.end, others);

  return (
    <div className="flex max-w-none! flex-1">
      <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
        <div className="empty:hidden">
          <DemoNotice />
        </div>
        <header className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-[30px] leading-[1.2] font-semibold tracking-[-0.015em]">
              <bdi>{name}</bdi>
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] font-medium text-dim">
              <Initials name={name} />
              <span>
                {member.role || t.header.noRole}
                {member.active ? "" : t.header.inactive}
              </span>
              {showToday && (
                <span className="inline-flex items-center gap-2">
                  {t.header.today}{" "}
                  <PresenceTag status={status} label={status ? strings.presence[status] : t.actions.notMarked} />
                </span>
              )}
              <span className="flex items-center gap-1">
                <SourceMark from="jira" labels={src} />
                {!member.jiraAccountId ? (
                  t.header.notLinked
                ) : site && !sample ? (
                  <a
                    className="underline underline-offset-2"
                    href={`https://${site}/jira/people/${encodeURIComponent(member.jiraAccountId)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {jiraName}
                  </a>
                ) : (
                  jiraName
                )}
              </span>
              <span className="flex items-center gap-1">
                <SourceMark from="github" labels={src} />
                {!member.githubLogin ? (
                  t.header.notLinked
                ) : sample ? (
                  member.githubLogin
                ) : (
                  <a
                    className="underline underline-offset-2"
                    href={`https://${s.settings.githubHost}/${encodeURIComponent(member.githubLogin)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {member.githubLogin}
                  </a>
                )}
              </span>
            </p>
          </div>
          <div className="ms-auto flex shrink-0 flex-wrap items-center justify-end gap-3">
            <TextLink href="/team">{t.actions.wholeTeam}</TextLink>
            <DialogButton label={t.actions.allStats} title={t.actions.allStats} variant="wide">
              <p className="mb-3 text-sm text-dim">{t.figures.lastDays(days)}</p>
              {hasWork && partial && (
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  <Note label={t.actions.partial}>{partial}</Note>
                  <TextLink href="/settings">{t.actions.settings}</TextLink>
                </div>
              )}
              <div className="mb-4 flex">
                <RangeSwitch
                  base={`/people/${member.id}`}
                  days={days}
                  label={(n) => d.range(n)}
                  navLabel={d.rangeNav}
                />
              </div>
              <div className="grid gap-8 xl:grid-cols-2 [&>section]:p-0 sm:[&>section]:p-0 [&>section]:border-0">
                {hasWork && linked && (
                  <>
                    <Panel
                      title={
                        <>
                          {t.sections.weekly}
                          <SourceMark from="jira" labels={src} />
                        </>
                      }
                    >
                      <WeeklyTrend
                        points={weeklyTrend(s, start, end, member.id)}
                        unit={sz.unit}
                        t={d.weekly}
                        locale={locale}
                      />
                    </Panel>
                    {sz.unit !== "tickets" && (
                      <Panel
                        title={
                          <>
                            {t.sections.sizeChart}
                            <SourceMark from="jira" labels={src} />
                          </>
                        }
                        note={t.sections.sizeChartNote}
                      >
                        {sizes.length ? (
                          <SizeChart rows={sizes} unit={sz.unit} t={t.sizes} day={dur} />
                        ) : (
                          <p className="text-dim">{t.empty.noEstimated}</p>
                        )}
                      </Panel>
                    )}
                    <Panel
                      title={
                        <>
                          {t.sections.recent}
                          <SourceMark from="jira" labels={src} />
                        </>
                      }
                      note={mine.length > 15 ? t.figures.latest(15, mine.length) : t.figures.inRange(mine.length)}
                      className="xl:col-span-2"
                    >
                      {mine.length ? (
                        <FinishedTable flows={mine.slice(0, 15)} unit={sz.unit} t={d} src={src} locale={locale} />
                      ) : (
                        <p className="text-dim">{t.empty.nothingFinished}</p>
                      )}
                    </Panel>
                  </>
                )}
              </div>
            </DialogButton>
          </div>
        </header>

        <Panel title={t.notes.title} actions={<Info label={t.notes.privacy}>{t.notes.privacyText}</Info>}>
          {points.length > 0 && (
            <ul className="mb-4 grid gap-2">
              {points.map((x) => (
                <li key={x.text} className="rounded-md bg-sunk px-3 py-2">
                  <TicketText text={x.text} links={links} />
                  {x.from && <SourceMark from={x.from} labels={src} />}
                </li>
              ))}
            </ul>
          )}
          <Notes key={mode} memberId={member.id} notes={listNotes(member.id)} mode={mode} />
        </Panel>
        {hasWork && partial && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Note label={t.actions.partial}>{partial}</Note>
            <TextLink href="/settings">{t.actions.settings}</TextLink>
          </div>
        )}
        <div className="grid gap-4 xl:grid-cols-2">
          {hasWork && (
            <Panel title={t.sections.timeTaken} note={t.sections.workingDays(range)}>
              <ul className="divide-y divide-line">
                {durations.map((x) => (
                  <li key={x.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-3">
                    <span className="font-medium">
                      {x.label}
                      <SourceMark from={x.from} labels={src} />
                    </span>
                    <span className={`text-3xl ${figureClass}`}>{dur(x.d.median)}</span>
                    {x.d.n > 0 && (
                      <span className="col-span-2 text-sm text-dim">
                        {t.figures.within(dur(x.d.p85))},{" "}
                        {x.d.n < 5 ? (
                          <strong className="font-medium text-ink">
                            {t.figures.only(x.d.n, noun(x.key))}
                            {x.key === "firstReview" && unreadNote}
                          </strong>
                        ) : (
                          <>
                            {t.figures.count(x.d.n, noun(x.key))}
                            {x.key === "firstReview" && unreadNote}
                          </>
                        )}
                        . {t.figures.teamMedian(dur(x.team))}.
                      </span>
                    )}
                    {x.key === "firstReview" && x.d.median === null && !activity.length && (
                      <span className="col-span-2 text-sm">
                        <TextLink href="/settings">{githubLink}</TextLink>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {hasWork && (
            <Panel
              title={t.sections.output}
              actions={<Info label={t.output.about}>{t.output.help}</Info>}
            >
              <dl className="divide-y divide-line">
                {counts.map(([label, value, team, unit, from]) => (
                  <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-3">
                    <dt className="font-medium">
                      {label}
                      <SourceMark from={from} labels={src} />
                    </dt>
                    <dd className={`text-3xl ${figureClass}`}>{value}</dd>
                    {value !== "–" && (
                      <dd className="col-span-2 text-sm text-dim">
                        {t.figures.teamMedian(team)}
                        {unit && `, ${unit}`}
                        {from === "jira"
                          ? me.doneIssues === null
                            ? ""
                            : me.doneIssues === 0
                              ? t.figures.noneFinished
                              : me.doneIssues < 5
                                ? t.figures.onlyFinished(me.doneIssues)
                                : ""
                          : ""}
                      </dd>
                    )}
                    {from === "github" && value === "–" && !activity.length && (
                      <dd className="col-span-2 text-sm">
                        <TextLink href="/settings">{githubLink}</TextLink>
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
            </Panel>
          )}

          <Panel
            title={t.sections.presence}
            note={t.actions.presenceDays(total, range)}
            actions={<TextLink href="/presence">{t.actions.calendar}</TextLink>}
            className="xl:col-span-2"
          >
            <div
              role="img"
              aria-label={segments.map((x) => `${x.label} ${x.n}`).join(", ")}
              className="mb-3 flex h-8 gap-0.5 overflow-hidden rounded-sm"
            >
              {segments.map((x) => (
                <span
                  key={x.label}
                  title={`${x.label}: ${t.figures.dayCount(x.n)}`}
                  className={x.color}
                  style={{ flexGrow: x.n, flexBasis: 0 }}
                />
              ))}
            </div>
            <ul className="flex flex-wrap gap-x-6 gap-y-2">
              {segments.map((x) => (
                <li key={x.label} className="flex items-center gap-2">
                  <span aria-hidden className={`size-3 rounded-sm ${x.color}`} />
                  {x.label} <span className="font-medium tabular-nums">{x.n}</span>
                </li>
              ))}
            </ul>
          </Panel>

          {!hasWork ? (
            <Empty title={t.empty.noJira}>
              <TextLink href="/settings">{t.empty.connectJira}</TextLink>
            </Empty>
          ) : !linked ? (
            <Empty title={t.empty.jiraNotLinked}>
              <TextLink href="/team/manage">{t.empty.linkJira}</TextLink>
            </Empty>
          ) : (
            <div className="grid content-start gap-4 xl:col-span-2">
              <Panel
                title={
                  <>
                    {mine.length ? t.sections.ticketTime : t.empty.noFinished}
                    <SourceMark from={mineReview} labels={src} />
                  </>
                }
              >
                {me.cycle.median === null && mine.length > 0 && (
                  <p className="flex flex-wrap items-center gap-2 text-sm tabular-nums text-dim">
                    {t.figures.finishedIn(days, mine.length)}
                  </p>
                )}
                {me.cycle.median !== null && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Figure value={dur(me.cycle.median)} label={t.figures.usual} />
                      <Figure value={dur(me.review.median)} label={t.figures.inReview} />
                      <Figure value={dur(median(teamDone.map((f) => f.cycleDays)))} label={t.figures.team} />
                    </div>
                    <p className="mt-4 flex flex-wrap items-center gap-2 text-sm tabular-nums text-dim">
                      {t.figures.timedIn(days, me.cycle.n)}
                      {me.cycle.n < 5 && <Chip title={t.figures.tooFew(me.cycle.n)}>{t.actions.tooFew}</Chip>}
                    </p>
                    <Bar
                      className="mt-4 h-4"
                      max={(me.dev.median ?? 0) + (me.review.median ?? 0)}
                      label={t.figures.bar(dur(me.dev.median), dur(me.review.median))}
                      segments={[
                        {
                          value: me.dev.median ?? 0,
                          color: "bg-brand",
                          title: `${t.actions.dev} ${dur(me.dev.median)}`,
                        },
                        {
                          value: me.review.median ?? 0,
                          color: "bg-review",
                          title: `${t.actions.review} ${dur(me.review.median)}`,
                        },
                      ]}
                    />
                    <div className="mt-3">
                      <Legend
                        items={[
                          ["size-3 rounded-sm bg-brand", t.actions.dev],
                          ["size-3 rounded-sm bg-review", t.actions.review],
                        ]}
                      />
                    </div>
                  </>
                )}
              </Panel>
              <Panel
                title={
                  <span className="whitespace-nowrap">
                    {t.sections.inProgress}
                    <SourceMark from="jira" labels={src} />
                  </span>
                }
              >
                {me.inProgress.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-start">
                      <thead className="sr-only">
                        <tr>
                          <th>{t.table.ticket}</th>
                          <th>{t.table.summary}</th>
                          <th>{t.table.timeUnder}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {me.inProgress.map((f) => (
                          <tr key={f.issue.key} className="align-top">
                            <td className="whitespace-nowrap py-2 pe-3">
                              <IssueLink flow={f} />
                            </td>
                            <td className="min-w-0 py-2 pe-3">
                              {f.issue.summary}
                              {f.blockedSince && (
                                <span className="block font-medium text-accent">
                                  {t.figures.blockedFor(
                                    inWords(workingDaysBetween(s, null, f.blockedSince, new Date().toISOString())),
                                  )}
                                </span>
                              )}
                              <span className="block text-sm text-dim">
                                {f.issue.status}
                                {sz.unit !== "tickets" &&
                                  sz.of(f.issue) !== null &&
                                  `, ${d.weekly.amount(sz.of(f.issue) ?? 0, sz.unit)}`}
                              </span>
                            </td>
                            <td className="whitespace-nowrap py-2 text-end font-medium tabular-nums">
                              {!f.blockedSince && (
                                <>
                                  {t.figures.soFar(dur(f.ageDays))}
                                  <Bar
                                    className="ms-auto mt-1 h-1.5 w-20"
                                    max={oldest}
                                    label={dur(f.ageDays)}
                                    segments={[
                                      { value: f.ageDays ?? 0, color: "bg-brand", title: dur(f.ageDays) },
                                    ]}
                                  />
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-dim">{t.empty.nothingProgress}</p>
                )}
              </Panel>
            </div>
          )}
        </div>
        <div>
          {!activity.length ? (
            <Empty title={githubConnected ? t.empty.noGithub : t.empty.notConnected}>
              <TextLink href="/settings">{githubLink}</TextLink>
            </Empty>
          ) : !reviewMine ? (
            <Empty title={t.empty.githubNotLinked}>
              <TextLink href="/team/manage">{t.empty.linkGithub}</TextLink>
            </Empty>
          ) : (
            <ReviewPanel
              now={reviewMine}
              before={reviewPrev}
              period={periods}
              mine={mineUnread}
              mineClosed={mineClosedUnread}
              others={othersUnread}
              earlierMine={earlierMineUnread}
              earlierMineClosed={earlierMineClosedUnread}
              earlierOthers={earlierOthersUnread}
              t={t.review}
              src={src}
              locale={locale}
              day={dur}
            />
          )}
        </div>
        {hasWork && linked && (
          <section aria-label={t.sections.trends}>
            <Trends
              unit={sz.unit}
              name={name}
              t={strings.trends}
              src={src}
              locale={locale}
              points={trend(s, flows, new Date(), member.id)}
              team={trend(loaded, flows, new Date())}
            />
            {syncNote(s.settings, d) && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <Note label={t.actions.sync}>{syncNote(s.settings, d)}</Note>
                <TextLink href="/settings">{t.actions.settings}</TextLink>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
