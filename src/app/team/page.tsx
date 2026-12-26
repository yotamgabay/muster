import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TextLink } from "@/components/charts";
import { Trends } from "@/components/trends";
import { buttonClass, Initials, PageHead, PresenceTag } from "@/components/ui";
import { plural } from "@/lib/brief";
import { formatDays, today } from "@/lib/dates";
import { listNotes, loadSnapshot } from "@/lib/db";
import { issueFlows, memberStats } from "@/lib/metrics";
import { trend } from "@/lib/trends";
import { lastDays } from "../flow/shared";

export const metadata: Metadata = { title: "Team" };

export default function TeamPage() {
  const s = loadSnapshot();
  const members = s.members.filter((m) => m.active);
  if (!members.length) redirect("/team/manage");
  const { start, end } = lastDays(30);
  const stats = new Map(memberStats(s, start, end).map((x) => [x.memberId, x]));
  const now = today();
  const status = new Map(s.presence.filter((p) => p.day === now).map((p) => [p.memberId, p.status]));
  const open = new Map<number, number>();
  for (const n of listNotes()) if (!n.done) open.set(n.memberId, (open.get(n.memberId) ?? 0) + 1);

  return (
    <>
      <PageHead
        title="Team"
        sub={
          s.issues.length ? (
            <>
              Pick a person, or see <TextLink href="/flow">delivery times for everyone</TextLink>.
            </>
          ) : (
            "Pick a person."
          )
        }
        actions={
          <Link href="/team/manage" className={buttonClass.plain}>
            Manage team
          </Link>
        }
      />
      {s.issues.length > 0 && (
        <section aria-label="How the team is doing" className="mb-4">
          <Trends name="Team" points={trend(s, issueFlows(s), new Date())} />
        </section>
      )}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {members.map((m) => {
          const x = stats.get(m.id);
          const doing = x?.inProgress[0];
          const notes = open.get(m.id);
          return (
            <li key={m.id} className="min-w-0">
              <Link
                href={`/people/${m.id}`}
                className="flex h-full flex-col gap-4 rounded-[10px] border border-line bg-panel p-4 hover:border-brand sm:p-5"
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <Initials name={m.name} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium leading-tight">
                        <bdi>{m.name}</bdi>
                      </span>
                      <span className="block text-dim">{m.role}</span>
                    </span>
                  </span>
                  <PresenceTag status={status.get(m.id) ?? null} />
                </span>
                {x && s.issues.length > 0 && (
                  <span className="mt-auto block">
                    <span className="block truncate">
                      {doing ? `Doing: ${doing.issue.summary}` : "Nothing in progress"}
                    </span>
                    <span className="block text-sm text-dim">
                      {x.cycle.median === null
                        ? "No finished tasks in 30 days"
                        : `A task usually takes ${formatDays(x.cycle.median)}${x.cycle.n < 5 ? ` (only ${x.cycle.n} finished)` : ""}`}
                      {notes ? ` · ${plural(notes, "note")} for 1:1` : ""}
                    </span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
