import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { TextLink } from "@/components/charts";
import { DialogButton } from "@/components/dialog-button";
import { DemoNotice } from "@/components/shell-context";
import { headcount, isCount } from "@/lib/brief";
import { today } from "@/lib/dates";
import { getMode, listDirectory, listMembers, listNotes, loadSnapshot } from "@/lib/db";
import { LANG_COOKIE, parseLang } from "@/lib/lang";
import { openTodos, taskMark } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { isDoneIssue, sizing } from "@/lib/metrics";
import { teamLoad } from "@/lib/team";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { storedByMember } from "./manage/stored";
import { TeamList } from "./manage/team-list";
import { PeopleList, PersonDetail, type TaskLine } from "./queue";

export const metadata: Metadata = { title: "Team" };

/** The Team screen: every active person, and one of them opened. */
export default async function TeamPage({ searchParams }: { searchParams?: Promise<{ person?: string }> }) {
  const strings = parseLang((await cookies()).get(LANG_COOKIE)?.value) === "he" ? he : en;
  const t = strings.team;
  const picked = (await searchParams)?.person;
  const s = loadSnapshot();
  const mode = getMode();
  const members = s.members.filter((m) => m.active);
  const first = members[0];
  if (!first) redirect("/team/manage");
  const selected = members.find((m) => String(m.id) === picked) ?? first;

  const now = today();
  const status = new Map(s.presence.filter((p) => p.day === now).map((p) => [p.memberId, p.status]));
  // On a day off with nobody marked, nobody is said to be "Not marked".
  const counts = isCount(headcount(s, now));
  const presence = (id: number) => {
    const marked = status.get(id);
    if (marked) return strings.presence[marked];
    return counts ? strings.notMarked : null;
  };

  const loads = new Map(teamLoad(s).map((x) => [x.memberId, x]));
  const { unit } = sizing(s);
  const sprint = s.sprints.some((x) => x.state === "active");
  const max = Math.max(0, ...[...loads.values()].map((x) => x.done + x.progress + x.notStarted));
  const rows = members.map((m) => {
    const x = loads.get(m.id);
    return {
      id: m.id,
      name: memberName(m, s.members),
      sub: presence(m.id),
      end: x?.linked && sprint ? t.left(Math.round((x.progress + x.notStarted) * 10) / 10, unit) : "",
    };
  });

  const load = loads.get(selected.id);
  const tickets: TaskLine[] = (load?.tasks ?? []).map((x) => ({
    id: x.key,
    key: x.key,
    title: x.title,
    status: x.state === "blocked" ? t.blocked : strings.today.stages[["todo", "progress", "review"].indexOf(x.state)]!,
    blocked: x.state === "blocked",
  }));
  const meetingTasks: TaskLine[] = openTodos()
    .filter((p) => p.state === "checked" && p.assigneeId === selected.id)
    .flatMap((p) => {
      const key = taskMark(p.id)?.key;
      const issue = key ? s.issues.find((i) => i.key === key) : undefined;
      // Done in Jira, or already listed as a ticket: that ticket row is the one to show.
      if (issue && (isDoneIssue(s, issue) || tickets.some((x) => x.key === key))) return [];
      const inJira = !!key;
      return [
        {
          id: `point:${p.id}`,
          key: t.meeting,
          title: p.text,
          status: inJira ? t.inJira : p.title,
          long: !inJira,
        },
      ];
    });
  const notes = listNotes(selected.id).filter((n) => !n.done).length;
  const page = `/people/${selected.id}`;
  const who = [selected.role, presence(selected.id)].filter(Boolean).join(", ");

  return (
    <div className="flex max-w-none! flex-1 max-[900px]:flex-col">
      <PeopleList
        title={strings.nav.team}
        tools={
          <>
            <TextLink href="/flow">{t.delivery}</TextLink>
            <TextLink href="/presence">{t.presence}</TextLink>
            <DialogButton label={t.manage} title={t.manage} variant="wide" keepMounted>
              {/* The dialog's own words are not translated yet. */}
              <div dir="ltr" lang="en">
                <TeamList
                  key={mode}
                  embedded
                  members={listMembers()}
                  directory={listDirectory()}
                  mode={mode}
                  stored={storedByMember()}
                />
              </div>
            </DialogButton>
          </>
        }
        notice={
          <div className="px-5 empty:hidden">
            <DemoNotice />
          </div>
        }
        rows={rows}
        selected={selected.id}
      />
      <div className="min-w-0 flex-1">
        <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
          <PersonDetail
            t={t}
            name={memberName(selected, s.members)}
            who={who}
            load={
              s.issues.length && load?.linked && sprint
                ? { done: load.done, progress: load.progress, notStarted: load.notStarted, max, unit }
                : null
            }
            instead={
              !s.issues.length ? (
                <TextLink href="/settings">{strings.today.connectInSettings}</TextLink>
              ) : !load?.linked ? (
                strings.today.notLinked
              ) : (
                strings.today.noSprint
              )
            }
            tasks={[...tickets, ...meetingTasks]}
            links={
              <>
                <TextLink href={page}>{t.page}</TextLink>
                {notes > 0 && <TextLink href={page}>{t.notes(notes)}</TextLink>}
              </>
            }
          />
        </div>
      </div>
    </div>
  );
}
