import type { Metadata } from "next";
import { cookies } from "next/headers";
import { TextLink } from "@/components/charts";
import { DemoNotice } from "@/components/shell-context";
import { connectedSources, getMode, listPullActivity, loadSnapshot } from "@/lib/db";
import { LANG_COOKIE, parseLang } from "@/lib/lang";
import { memberName } from "@/lib/member-name";
import { loginKey } from "@/lib/metrics";
import { shortNames } from "@/lib/names";
import { type QueueRow, reviewQueue } from "@/lib/review-queue";
import { ticketLinks } from "@/lib/tickets";
import { lastCommit } from "@/lib/today";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { QueueDetail, type QueueLine, QueueList } from "./queue";

export const metadata: Metadata = { title: "Reviews" };

/** The Reviews screen: the open pull requests, oldest first, and one of them opened. */
export default async function ReviewsPage({ searchParams }: { searchParams?: Promise<{ pr?: string }> }) {
  const strings = parseLang((await cookies()).get(LANG_COOKIE)?.value) === "he" ? he : en;
  const t = strings.reviews;
  const picked = (await searchParams)?.pr;
  const s = loadSnapshot();
  const activity = listPullActivity();
  const queue = reviewQueue(s, activity, new Date());
  const selected = queue.find((x) => x.pull.id === picked) ?? queue[0];
  const byPull = new Map(activity.map((a) => [a.pullId, a]));

  const members = s.members.filter((m) => m.active);
  const full = members.map((m) => memberName(m, s.members));
  const short = shortNames(full);
  const byLogin = new Map(
    members.flatMap((m, i) =>
      m.githubLogin ? [[loginKey(m.githubLogin), { full: full[i]!, short: short[i]! }] as const] : [],
    ),
  );
  const fullName = (login: string) => byLogin.get(loginKey(login))?.full ?? login;
  const firstName = (login: string) => byLogin.get(loginKey(login))?.short ?? login;

  const status = (row: QueueRow) => {
    if (row.state === "unread") return t.unread;
    if (row.state === "ready") return strings.today.ready;
    if (row.state === "changes" && row.changer) return t.changes(firstName(row.changer));
    if (row.state === "failing") {
      const failed = lastCommit(byPull.get(row.pull.id))?.runs?.failed;
      return failed ? t.failing(failed) : strings.today.checksFailing;
    }
    return strings.today.waiting(t.age(row.days), row.reviewer ? firstName(row.reviewer) : null);
  };
  const rows: QueueLine[] = queue.map((row) => ({
    id: row.pull.id,
    title: row.pull.title,
    status: status(row),
    tone: row.tone,
    author: fullName(row.pull.author),
  }));

  const connected = getMode() === "demo" || connectedSources().includes("github");

  return (
    <div className="flex max-w-none! flex-1 max-[900px]:flex-col">
      <QueueList
        t={t}
        title={strings.nav.reviews}
        notice={
          <div className="px-5 pt-4 empty:hidden">
            <DemoNotice />
          </div>
        }
        empty={
          <div className="mx-5 mb-5 text-sm">
            {connected ? (
              <p className="font-medium">{t.noPulls}</p>
            ) : (
              <TextLink href="/settings">{t.connect}</TextLink>
            )}
          </div>
        }
        rows={rows}
        selected={selected?.pull.id ?? null}
      />
      <div className="min-w-0 flex-1">
        {selected && (
          <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
            <QueueDetail
              row={selected}
              t={t}
              today={strings.today}
              status={status(selected)}
              who={
                selected.reviewer
                  ? t.who(firstName(selected.pull.author), firstName(selected.reviewer))
                  : firstName(selected.pull.author)
              }
              links={ticketLinks(s.issues)}
              commit={lastCommit(byPull.get(selected.pull.id))}
              approvers={selected.approvers.map(fullName)}
              files={byPull.get(selected.pull.id)?.files}
            />
          </div>
        )}
      </div>
    </div>
  );
}
