import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { TextLink } from "@/components/charts";
import { DemoNotice } from "@/components/shell-context";
import { type From, SourceMark } from "@/components/source";
import { TicketText } from "@/components/ticket-text";
import { Initials, Note } from "@/components/ui";
import { standup, standupGap, standupNote, standupText } from "@/lib/brief";
import { formatDay, today } from "@/lib/dates";
import { loadSnapshot } from "@/lib/db";
import { LANG_COOKIE, parseLang } from "@/lib/lang";
import { ticketLinks } from "@/lib/tickets";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { CopyButton } from "./copy";

export const metadata: Metadata = { title: "Standup" };

/** The tag's colour: blocked and slow stand out, the rest is quiet. */
const TONE = { accent: "font-medium text-accent", ok: "text-ok", dim: "text-dim" } as const;

function Line({
  tag,
  tone,
  name,
  href,
  note,
  from,
  links,
}: {
  tag: string;
  tone: keyof typeof TONE;
  name: string;
  href: string;
  note?: string;
  /** Which system the item comes from. */
  from: From;
  /** Jira keys to link, from ticketLinks. */
  links?: Record<string, string>;
}) {
  return (
    <li className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 py-1">
      <span className={TONE[tone]}>{tag}</span>
      <span className="min-w-0">
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          dir="auto"
          className="[overflow-wrap:anywhere] hover:underline"
        >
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

/** The Standup screen: one block per person with what they finished, opened and have under way. */
export default async function StandupPage() {
  const strings = parseLang((await cookies()).get(LANG_COOKIE)?.value) === "he" ? he : en;
  const t = strings.standup;
  const shared = strings.today;
  const locale = shared.fresh.locale;
  const s = loadSnapshot();
  const st = standup(s);
  const links = ticketLinks(s.issues);
  const anySlow = st.rows.some((r) => r.now.some((f) => f.late));
  return (
    <div className="flex max-w-none! flex-1">
      <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
        <div className="empty:hidden">
          <DemoNotice />
        </div>
        <header className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-[30px] leading-[1.2] font-semibold tracking-[-0.015em]">{t.title}</h1>
            <p className="mt-1 text-[13px] font-medium text-dim">
              {t.since(formatDay(st.since, { weekday: "long" }, locale))}
            </p>
          </div>
          {s.issues.length > 0 && (
            <CopyButton
              className="ms-auto"
              text={standupText(st, today(), t, locale, shared.notLinked)}
              label={shared.copy}
              done={shared.copied}
              failed={shared.noCopy}
            />
          )}
        </header>
        {!s.issues.length ? (
          <p className="text-sm">
            <span className="font-medium">{shared.noJira}</span>{" "}
            <TextLink href="/settings">{shared.connectInSettings}</TextLink>
          </p>
        ) : (
          <>
            {st.rows.length ? (
              <ul className="flex flex-col">
                {st.rows.map((r) => {
                  const gap = standupGap(r, t, shared.notLinked);
                  return (
                    <li
                      key={r.member.id}
                      className="grid gap-x-6 gap-y-1 border-t border-line py-4 md:grid-cols-[12rem_minmax(0,1fr)]"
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
                            tag={t.tags.finished}
                            tone="ok"
                            name={f.issue.summary}
                            href={f.issue.url}
                            note={f.issue.key}
                            from="jira"
                            links={links}
                          />
                        ))}
                        {r.opened.map((p) => (
                          <Line
                            key={p.id}
                            tag={t.tags.opened}
                            tone="ok"
                            name={p.title}
                            href={p.url}
                            note={t.pullRequest}
                            from="github"
                          />
                        ))}
                        {r.now.map((f) => (
                          <Line
                            key={f.issue.key}
                            tag={
                              f.blockedSince
                                ? t.tags.blocked
                                : f.late
                                  ? t.tags.slow
                                  : f.inReview
                                    ? t.tags.inReview
                                    : t.tags.doing
                            }
                            tone={f.blockedSince || f.late ? "accent" : "dim"}
                            name={f.issue.summary}
                            href={f.issue.url}
                            from="jira"
                            links={links}
                            note={standupNote(f, t.text, shared.duration)}
                          />
                        ))}
                        {gap && <li className="py-1 text-dim">{gap}</li>}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm">
                <span className="font-medium">{t.noOne}</span>{" "}
                <TextLink href="/team/manage">{t.addYourPeople}</TextLink>
              </p>
            )}
            {anySlow && (
              <div className="border-t border-line pt-4">
                <Note label={t.tags.slow}>{t.slowNote}</Note>
              </div>
            )}
            {st.away.length > 0 && (
              <p className="border-t border-line pt-4 text-dim">
                {t.away(
                  st.away.map((a) => `${a.member.name} (${strings.presence[a.status].toLowerCase()})`).join(", "),
                )}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
