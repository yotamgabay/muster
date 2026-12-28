import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TextLink } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { TeamTabs } from "@/components/team-tabs";
import { Trends } from "@/components/trends";
import { Note, PageHead } from "@/components/ui";
import { headcount, isCount, plural, reviewStat } from "@/lib/brief";
import { formatDays, today } from "@/lib/dates";
import { getMode, listDirectory, listMembers, listNotes, loadSnapshot } from "@/lib/db";
import { memberName } from "@/lib/member-name";
import { issueFlows, memberStats, sizing } from "@/lib/metrics";
import { trend } from "@/lib/trends";
import { lastDays, syncNote } from "../flow/shared";
import { storedByMember } from "./manage/stored";
import { TeamList } from "./manage/team-list";
import { type TeamRowView, TeamTable } from "./team-table";

export const metadata: Metadata = { title: "Team" };

export default function TeamPage() {
  const s = loadSnapshot();
  const mode = getMode();
  const members = s.members.filter((m) => m.active);
  if (!members.length) redirect("/team/manage");
  const { start, end } = lastDays(30);
  const stats = new Map(memberStats(s, start, end).map((x) => [x.memberId, x]));
  const now = today();
  const status = new Map(s.presence.filter((p) => p.day === now).map((p) => [p.memberId, p.status]));
  const open = new Map<number, number>();
  for (const n of listNotes()) if (!n.done) open.set(n.memberId, (open.get(n.memberId) ?? 0) + 1);
  const hasWork = s.issues.length > 0;
  const clock = new Date();
  const flows = issueFlows(s, clock);
  const review = reviewStat(s, flows, clock);

  const rows: TeamRowView[] = members.map((m) => {
    const x = stats.get(m.id);
    return {
      id: m.id,
      name: memberName(m, s.members),
      role: m.role,
      status: status.get(m.id) ?? null,
      doing: !x
        ? []
        : x.doneIssues === null
          ? null
          : x.inProgress.map((f) => ({ key: f.issue.key, summary: f.issue.summary })),
      usual: !x
        ? ""
        : x.cycle.median === null
          ? x.doneIssues === null
            ? "Jira not linked"
            : x.doneIssues
              ? `${x.doneIssues} finished in 30 days`
              : "No finished tickets in 30 days"
          : `A ticket usually takes ${formatDays(x.cycle.median)}${x.cycle.n < 5 ? ` (only ${x.cycle.n} timed)` : ""}`,
      days: x ? x.cycle.median : null,
      few: x && x.cycle.median !== null && x.cycle.n < 5 ? x.cycle.n : null,
      notes: open.get(m.id) ?? 0,
    };
  });
  const sync = syncNote(s.settings);

  return (
    <>
      <PageHead
        title="Team"
        actions={
          <DialogButton label="Manage team" title="Manage team" variant="wide" keepMounted>
            <TeamList
              key={mode}
              embedded
              members={listMembers()}
              directory={listDirectory()}
              mode={mode}
              stored={storedByMember()}
            />
          </DialogButton>
        }
      />
      <TeamTabs current="list" />
      {hasWork && (
        <section aria-label="How the team is doing" className="mb-4">
          <Trends
            unit={sizing(s).unit}
            name="Team"
            points={trend(s, flows, clock)}
            counts={review ? { review: `Median of ${plural(review.n, "ticket")} in the last 4 weeks` } : undefined}
          />
          {sync && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <Note label="Sync needed">{sync}</Note>
              <TextLink href="/settings">Settings</TextLink>
            </div>
          )}
        </section>
      )}
      <TeamTable rows={rows} hasWork={hasWork} showToday={isCount(headcount(s, now))} />
    </>
  );
}
