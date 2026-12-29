import type { Metadata } from "next";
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
  PageHead,
  Panel,
  PRESENCE_META,
  PresenceTag,
} from "@/components/ui";
import { inDays, plural, talkingPoints } from "@/lib/brief";
import { formatDay, formatDays, today } from "@/lib/dates";
import {
  connectedSources,
  getMode,
  listDirectory,
  listMembers,
  listNotes,
  listPullActivity,
  loadSnapshot,
} from "@/lib/db";
import { memberName } from "@/lib/member-name";
import {
  amount,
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
import { finishedIn, lastDays, median, parseDays, partialNote, type Search, syncNote } from "../../flow/shared";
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
  const days = parseDays((await searchParams).days);
  const loaded = loadSnapshot();
  const member = loaded.members.find((m) => String(m.id) === id);
  if (!member) notFound();
  const name = memberName(member, loaded.members);
  // include this person in the statistics even when they are no longer active
  const s = { ...loaded, members: loaded.members.map((m) => (m === member ? { ...m, active: true } : m)) };
  const { start, end } = lastDays(days);
  const partial = partialNote(days, s.settings);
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
  const githubLink = githubConnected ? "Sync GitHub in Settings" : "Connect GitHub and sync in Settings";

  // Each figure says GitHub only when a linked pull request gave it a number, from the team's tickets it is compared with.
  const mineReview = reviewFrom(mine, "devDays", "reviewDays");
  const unread = (me.mergedPulls ?? 0) - me.readPulls;
  const unreadNote = unread > 0 ? `, no review data for ${unread} of ${me.mergedPulls}` : "";
  const durations: { label: string; d: Dist; team: number | null; from: From }[] = (
    [
      ["Dev time", "devDays", me.dev, reviewFrom(teamDone, "devDays")],
      ["Review time", "reviewDays", me.review, reviewFrom(teamDone, "reviewDays")],
      ["Cycle time", "cycleDays", me.cycle, "jira"],
    ] as const
  ).map(([label, k, d, from]) => ({ label, d, team: dist(teamDone.map((f) => f[k])).median, from }));
  const firstReviewTeam = median(all.map((x) => x.firstReview.median));
  durations.push({ label: "First review", d: me.firstReview, team: firstReviewTeam, from: "github" });
  const num = (n: number | null, digits = 0) => (n === null ? "–" : n.toFixed(digits));
  const sz = sizing(s);
  // Counting tickets, the two size rows would only repeat "Finished tickets".
  const sizeRows =
    sz.unit === "tickets"
      ? []
      : ([
          [
            "Finished estimated days",
            num(me.donePoints, Number.isInteger(me.donePoints) ? 0 : 1),
            num(median(all.map((x) => x.donePoints)), 1),
            "",
            "jira",
          ],
          [
            "Estimated days per available day",
            num(me.pointsPerDay, 2),
            num(median(all.map((x) => x.pointsPerDay)), 2),
            `${me.availableDays} available days`,
            "jira",
          ],
        ] as const);
  const counts = [
    ["Finished tickets", num(me.doneIssues), num(median(all.map((x) => x.doneIssues)), 1), "", "jira"],
    ...sizeRows,
    [
      "Merged pull requests",
      num(showGithub ? me.mergedPulls : null),
      num(median(all.map((x) => x.mergedPulls)), 1),
      "",
      "github",
    ],
    [
      "Median pull request size",
      num(showGithub ? me.medianPullSize : null),
      num(median(all.map((x) => x.medianPullSize))),
      "lines changed",
      "github",
    ],
  ] as const;
  const total = PRESENCE.reduce((n, p) => n + presence.counts[p], presence.unmarked);
  const segments = [
    ...PRESENCE.map((p) => ({ label: PRESENCE_META[p].label, n: presence.counts[p], color: PRESENCE_META[p].bg })),
    { label: "Not marked", n: presence.unmarked, color: "border border-dim" },
  ].filter((x) => x.n > 0);
  const hasWork = s.issues.length > 0;
  // Without a Jira account the person's Jira figures are unknown, not zero.
  const linked = !!member.jiraAccountId;
  // The in-progress age bars share one scale: the longest time under way fills its bar. Blocked work has no bar.
  const oldest = Math.max(0, ...me.inProgress.flatMap((f) => (f.blockedSince ? [] : [f.ageDays ?? 0])));
  const points = talkingPoints(s, member.id);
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
    <>
      <PageHead
        title={name}
        sub={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Initials name={name} />
            <span>
              {member.role || "No role set"}
              {member.active ? "" : " (inactive)"}
            </span>
            {showToday && (
              <span className="inline-flex items-center gap-2">
                Today: <PresenceTag status={status} />
              </span>
            )}
            <span className="flex items-center gap-1">
              <SourceMark from="jira" />
              {!member.jiraAccountId ? (
                "not linked"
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
              <SourceMark from="github" />
              {!member.githubLogin ? (
                "not linked"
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
          </span>
        }
        actions={
          <>
            <TextLink href="/team">Whole team</TextLink>
            <DialogButton label="All statistics" title="All statistics" variant="wide">
              <p className="mb-3 text-sm text-dim">Last {days} days</p>
              {hasWork && partial && (
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  <Note label="Partial data">{partial}</Note>
                  <TextLink href="/settings">Settings</TextLink>
                </div>
              )}
              <div className="mb-4 flex">
                <RangeSwitch base={`/people/${member.id}`} days={days} />
              </div>
              <div className="grid gap-8 xl:grid-cols-2 [&>section]:p-0 sm:[&>section]:p-0 [&>section]:border-0">
                {hasWork && (
                  <Panel title="Time taken" note={`${formatDay(start)} to ${formatDay(end)}, working days`}>
                    <ul className="divide-y divide-line">
                      {durations.map((x) => (
                        <li key={x.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-3">
                          <span className="font-medium">
                            {x.label}
                            <SourceMark from={x.from} />
                          </span>
                          <span className={`text-3xl ${figureClass}`}>{formatDays(x.d.median)}</span>
                          {x.d.n > 0 && (
                            <span className="col-span-2 text-sm text-dim">
                              85% within {formatDays(x.d.p85)},{" "}
                              {x.d.n < 5 ? (
                                <strong className="font-medium text-ink">
                                  only {x.d.n} {x.label === "First review" ? "reviewed" : "timed"}
                                  {x.label === "First review" && unreadNote}
                                </strong>
                              ) : (
                                <>
                                  {x.d.n} {x.label === "First review" ? "reviewed" : "timed"}
                                  {x.label === "First review" && unreadNote}
                                </>
                              )}
                              . Team median {formatDays(x.team)}.
                            </span>
                          )}
                          {x.label === "First review" && x.d.median === null && !activity.length && (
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
                    title="Output"
                    actions={<Info label="About output">Depends on the kind of work taken on.</Info>}
                  >
                    <dl className="divide-y divide-line">
                      {counts.map(([label, value, team, unit, from]) => (
                        <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-3">
                          <dt className="font-medium">
                            {label}
                            <SourceMark from={from} />
                          </dt>
                          <dd className={`text-3xl ${figureClass}`}>{value}</dd>
                          {value !== "–" && (
                            <dd className="col-span-2 text-sm text-dim">
                              Team median {team}
                              {unit && `, ${unit}`}
                              {from === "jira"
                                ? me.doneIssues === null
                                  ? ""
                                  : me.doneIssues === 0
                                    ? ". None finished"
                                    : me.doneIssues < 5
                                      ? `. Only ${me.doneIssues} finished`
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
                  title="Presence"
                  note={`${total} working days, ${formatDay(start)} to ${formatDay(end)}`}
                  actions={<TextLink href="/presence">Calendar</TextLink>}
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
                        title={`${x.label}: ${plural(x.n, "day")}`}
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

                {hasWork && linked && (
                  <>
                    <Panel
                      title={
                        <>
                          Week by week
                          <SourceMark from="jira" />
                        </>
                      }
                    >
                      <WeeklyTrend points={weeklyTrend(s, start, end, member.id)} unit={sz.unit} />
                    </Panel>
                    {sz.unit !== "tickets" && (
                      <Panel
                        title={
                          <>
                            What each estimate takes them
                            <SourceMark from="jira" />
                          </>
                        }
                        note="Cycle time by estimate, in working days"
                      >
                        {sizes.length ? (
                          <SizeChart rows={sizes} unit={sz.unit} />
                        ) : (
                          <p className="text-dim">No estimated tickets finished in this range.</p>
                        )}
                      </Panel>
                    )}
                    <Panel
                      title={
                        <>
                          Recently finished
                          <SourceMark from="jira" />
                        </>
                      }
                      note={mine.length > 15 ? `Latest 15 of ${mine.length}` : `${mine.length} in this range`}
                      className="xl:col-span-2"
                    >
                      {mine.length ? (
                        <FinishedTable flows={mine.slice(0, 15)} unit={sz.unit} />
                      ) : (
                        <p className="text-dim">Nothing finished in this range.</p>
                      )}
                    </Panel>
                  </>
                )}
              </div>
            </DialogButton>
          </>
        }
      />

      {hasWork && partial && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <Note label="Partial data">{partial}</Note>
          <TextLink href="/settings">Settings</TextLink>
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {!hasWork ? (
          <Empty title="No Jira data synced yet">
            <TextLink href="/settings">Connect Jira in Settings</TextLink>
          </Empty>
        ) : !linked ? (
          <Empty title="Jira not linked">
            <TextLink href="/team/manage">Link their Jira account</TextLink>
          </Empty>
        ) : (
          <div className="grid content-start gap-4">
            <Panel
              title={
                <>
                  {mine.length ? "Ticket time" : "No finished work yet"}
                  <SourceMark from={mineReview} />
                </>
              }
            >
              {me.cycle.median === null && mine.length > 0 && (
                <p className="flex flex-wrap items-center gap-2 text-sm tabular-nums text-dim">
                  Last {days} days · {mine.length} finished
                </p>
              )}
              {me.cycle.median !== null && (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Figure value={formatDays(me.cycle.median)} label="usual" />
                    <Figure value={formatDays(me.review.median)} label="in review" />
                    <Figure value={formatDays(median(teamDone.map((f) => f.cycleDays)))} label="team" />
                  </div>
                  <p className="mt-4 flex flex-wrap items-center gap-2 text-sm tabular-nums text-dim">
                    Last {days} days · {me.cycle.n} timed
                    {me.cycle.n < 5 && <Chip title={`Only ${me.cycle.n}, too few to judge`}>Too few</Chip>}
                  </p>
                  <Bar
                    className="mt-4 h-4"
                    max={(me.dev.median ?? 0) + (me.review.median ?? 0)}
                    label={`Development ${formatDays(me.dev.median)}, review ${formatDays(me.review.median)}`}
                    segments={[
                      {
                        value: me.dev.median ?? 0,
                        color: "bg-brand",
                        title: `Development ${formatDays(me.dev.median)}`,
                      },
                      {
                        value: me.review.median ?? 0,
                        color: "bg-review",
                        title: `Review ${formatDays(me.review.median)}`,
                      },
                    ]}
                  />
                  <div className="mt-3">
                    <Legend
                      items={[
                        ["size-3 rounded-sm bg-brand", "Development"],
                        ["size-3 rounded-sm bg-review", "Review"],
                      ]}
                    />
                  </div>
                </>
              )}
            </Panel>
            <Panel
              title={
                <span className="whitespace-nowrap">
                  In progress now
                  <SourceMark from="jira" />
                </span>
              }
            >
              {me.inProgress.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="sr-only">
                      <tr>
                        <th>Ticket</th>
                        <th>Summary</th>
                        <th>Time under way</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {me.inProgress.map((f) => (
                        <tr key={f.issue.key} className="align-top">
                          <td className="whitespace-nowrap py-2 pr-3">
                            <IssueLink flow={f} />
                          </td>
                          <td className="min-w-0 py-2 pr-3">
                            {f.issue.summary}
                            {f.blockedSince && (
                              <span className="block font-medium text-accent">
                                {`Blocked for ${inDays(workingDaysBetween(s, null, f.blockedSince, new Date().toISOString()))}`}
                              </span>
                            )}
                            <span className="block text-sm text-dim">
                              {f.issue.status}
                              {sz.unit !== "tickets" &&
                                sz.of(f.issue) !== null &&
                                `, ${amount(sz.of(f.issue) ?? 0, sz.unit)}`}
                            </span>
                          </td>
                          <td className="whitespace-nowrap py-2 text-right font-medium tabular-nums">
                            {!f.blockedSince && (
                              <>
                                {`${formatDays(f.ageDays)} so far`}
                                <Bar
                                  className="ml-auto mt-1 h-1.5 w-20"
                                  max={oldest}
                                  label={formatDays(f.ageDays)}
                                  segments={[
                                    { value: f.ageDays ?? 0, color: "bg-brand", title: formatDays(f.ageDays) },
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
                <p className="text-dim">Nothing in progress.</p>
              )}
            </Panel>
          </div>
        )}
        <Panel title="For your next 1:1" actions={<Info label="Privacy">Only you can see this.</Info>}>
          {points.length > 0 && (
            <ul className="mb-4 grid gap-2">
              {points.map((x) => (
                <li key={x.text} className="rounded-md bg-ground px-3 py-2">
                  <TicketText text={x.text} links={links} />
                  {x.from && <SourceMark from={x.from} />}
                </li>
              ))}
            </ul>
          )}
          <Notes key={mode} memberId={member.id} notes={listNotes(member.id)} mode={mode} />
        </Panel>
      </div>
      <div className="mt-4">
        {!activity.length ? (
          <Empty title={githubConnected ? "No review data from GitHub yet" : "GitHub is not connected"}>
            <TextLink href="/settings">{githubLink}</TextLink>
          </Empty>
        ) : !reviewMine ? (
          <Empty title="No GitHub account linked">
            <TextLink href="/team/manage">Link their GitHub login</TextLink>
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
          />
        )}
      </div>
      {hasWork && linked && (
        <section aria-label="Trends" className="mt-4">
          <Trends
            unit={sz.unit}
            name={name}
            points={trend(s, flows, new Date(), member.id)}
            team={trend(loaded, flows, new Date())}
          />
          {syncNote(s.settings) && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <Note label="Sync needed">{syncNote(s.settings)}</Note>
              <TextLink href="/settings">Settings</TextLink>
            </div>
          )}
        </section>
      )}
    </>
  );
}
