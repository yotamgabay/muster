import type { Metadata } from "next";
import Link from "next/link";
import { TextLink } from "@/components/charts";
import { type From, SourceMark } from "@/components/source";
import { TicketText } from "@/components/ticket-text";
import { Empty, Initials, PageHead, Panel, PRESENCE_META } from "@/components/ui";
import { inDays, standup, standupText } from "@/lib/brief";
import { formatDay, today } from "@/lib/dates";
import { loadSnapshot } from "@/lib/db";
import { ticketLinks } from "@/lib/tickets";
import { CopyButton } from "./copy";

export const metadata: Metadata = { title: "Standup" };

function Line({
  tag,
  name,
  href,
  note,
  strong,
  from,
  links,
}: {
  tag: string;
  name: string;
  href: string;
  note?: string;
  strong?: boolean;
  /** Which system the item comes from. */
  from: From;
  /** Jira keys to link, from ticketLinks. */
  links?: Record<string, string>;
}) {
  return (
    <li className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 py-1">
      <span className={strong ? "font-medium text-accent" : "text-dim"}>{tag}</span>
      <span>
        <a href={href} target="_blank" rel="noreferrer" className="hover:underline">
          {name}
        </a>
        <SourceMark from={from} />
        {note && (
          <span className="text-dim">
            {" "}
            · <TicketText text={note} links={links} />
          </span>
        )}
      </span>
    </li>
  );
}

export default function StandupPage() {
  const s = loadSnapshot();
  const st = standup(s);
  const links = ticketLinks(s.issues);
  const anySlow = st.rows.some((r) => r.now.some((f) => f.late));
  return (
    <>
      <PageHead
        title="Standup"
        sub={`What changed since ${formatDay(st.since, { weekday: "long" })}`}
        actions={s.issues.length > 0 && <CopyButton text={standupText(st, today())} />}
      />
      {!s.issues.length ? (
        <Empty title="No Jira data synced yet">
          <TextLink href="/settings">Connect Jira in Settings</TextLink> to fill this in.
        </Empty>
      ) : (
        <Panel>
          {st.rows.length ? (
            <ul className="divide-y divide-line">
              {st.rows.map((r) => (
                <li
                  key={r.member.id}
                  className="grid gap-x-6 gap-y-1 py-4 first:pt-0 last:pb-0 md:grid-cols-[12rem_minmax(0,1fr)]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Initials name={r.member.name} />
                    <Link href={`/people/${r.member.id}`} className="min-w-0 text-lg font-medium hover:underline">
                      {r.member.name}
                    </Link>
                  </div>
                  <ul>
                    {r.finished.map((f) => (
                      <Line
                        key={f.issue.key}
                        tag="Finished"
                        name={f.issue.summary}
                        href={f.issue.url}
                        note={f.issue.key}
                        from="jira"
                        links={links}
                      />
                    ))}
                    {r.opened.map((p) => (
                      <Line key={p.id} tag="Opened" name={p.title} href={p.url} note="pull request" from="github" />
                    ))}
                    {r.now.map((f) => (
                      <Line
                        key={f.issue.key}
                        tag={f.blockedSince ? "Blocked" : f.late ? "Slow" : f.inReview ? "In review" : "Doing"}
                        strong={f.late || f.blockedSince !== null}
                        name={f.issue.summary}
                        href={f.issue.url}
                        from="jira"
                        links={links}
                        note={`${f.issue.key}${f.late && f.inReview ? ", in review" : ""}${f.ageDays === null ? "" : `, ${inDays(f.ageDays)}`}${f.late ? " so far" : ""}`}
                      />
                    ))}
                    {!r.finished.length && !r.opened.length && !r.now.length && (
                      <li className="py-1 text-dim">No tracked work. Worth asking what they are on.</li>
                    )}
                  </ul>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No one on the team yet">
              <TextLink href="/team/manage">Add your people</TextLink> to see their standup.
            </Empty>
          )}
          {anySlow && <p className="mt-4 text-dim">Slow: under way longer than 85% of similar finished work took.</p>}
          {st.away.length > 0 && (
            <p className="mt-4 border-t border-line pt-4 text-dim">
              Away: {st.away.map((a) => `${a.member.name} (${PRESENCE_META[a.status].label.toLowerCase()})`).join(", ")}
            </p>
          )}
        </Panel>
      )}
    </>
  );
}
