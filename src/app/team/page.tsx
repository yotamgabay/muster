import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TextLink } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { Trends } from "@/components/trends";
import { PageHead } from "@/components/ui";
import { headcount, isCount, reviewStat } from "@/lib/brief";
import { formatDays, today } from "@/lib/dates";
import { getMode, listDirectory, listMembers, listNotes, loadSnapshot } from "@/lib/db";
import { issueFlows, memberStats } from "@/lib/metrics";
import { trend } from "@/lib/trends";
import { lastDays, syncNote } from "../flow/shared";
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
      name: m.name,
      role: m.role,
      status: status.get(m.id) ?? null,
      doing: x ? x.inProgress.map((f) => ({ key: f.issue.key, summary: f.issue.summary })) : [],
      usual: !x
        ? ""
        : x.cycle.median === null
          ? "No finished tickets in 30 days"
          : `A ticket usually takes ${formatDays(x.cycle.median)}${x.cycle.n < 5 ? ` (only ${x.cycle.n} finished)` : ""}`,
      notes: open.get(m.id) ?? 0,
    };
  });

  return (
    <>
      <PageHead
        title="Team"
        sub={
          hasWork ? (
            <>
              Pick a person, or see <TextLink href="/flow">delivery times for everyone</TextLink>.
            </>
          ) : (
            "Pick a person."
          )
        }
        actions={
          <DialogButton label="Manage team" title="Manage team" variant="wide" keepMounted>
            <TeamList key={mode} embedded members={listMembers()} directory={listDirectory()} mode={mode} />
          </DialogButton>
        }
      />
      {hasWork && (
        <section aria-label="How the team is doing" className="mb-4">
          <Trends
            name="Team"
            points={trend(s, flows, clock)}
            counts={review ? { review: `Median of ${review.n} in the last 4 weeks` } : undefined}
          />
          {syncNote(s.settings) && <p className="mt-3 text-sm text-dim">{syncNote(s.settings)}</p>}
        </section>
      )}
      <div data-tip={rows.length ? "team" : undefined}>
        <TeamTable rows={rows} hasWork={hasWork} showToday={isCount(headcount(s, now))} />
      </div>
    </>
  );
}
