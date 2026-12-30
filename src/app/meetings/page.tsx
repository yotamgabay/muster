import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { DemoNotice } from "@/components/shell-context";
import { today } from "@/lib/dates";
import { getMode, listMembers } from "@/lib/db";
import { LANG_COOKIE, type Lang, parseLang } from "@/lib/lang";
import { libraryRows, memberName, openQuestions, searchLines } from "@/lib/meetings/store";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { nextMeeting } from "./calendar-actions";
import { matches, picked } from "./filter";
import { ClearSearch, Filters } from "./filters";
import { FollowUp } from "./follow-up";
import { Library, Search } from "./library";
import { dayName, speakerName, stripOf } from "./library-data";
import { NewMeetingButton } from "./new-meeting-dialog";
import { NextCard } from "./next-meeting";
import { RecordNow } from "./record-now";
import { dirOf, drawnAt, mmss, places, shown, unmarked } from "./shared";

export const metadata: Metadata = { title: "Meetings" };

function Marked({ text, words }: { text: string; words: string }) {
  const out: ReactNode[] = [];
  const drawn = shown(text);
  // The places are found in the stored text; drawnAt moves them past the marks shown() adds.
  const at = drawnAt(text);
  let from = 0;
  for (const [start, end] of places(text, words)) {
    out.push(
      drawn.slice(from, at(start)),
      <mark key={start} className="rounded-sm bg-warn-soft text-ink">
        {drawn.slice(at(start), at(end))}
      </mark>,
    );
    from = at(end);
  }
  return (
    <>
      {out}
      {drawn.slice(from)}
    </>
  );
}

/** `only`: the meetings a kind or person was chosen for, when one was. */
function Found({ words, only, lang }: { words: string; only?: number[]; lang: Lang }) {
  const strings = lang === "he" ? he : en;
  const t = strings.library;
  const hits = searchLines(words, 50, only);
  const now = today();
  return (
    <section>
      <p className="mt-[26px] mb-2 flex flex-wrap items-baseline gap-x-3 text-dim">
        <span>{hits.length ? t.moments(hits.length) : t.noMatch}</span>
        {hits.length === 50 && <span>{t.recent}</span>}
        <ClearSearch />
      </p>
      {hits.map((h) => (
        <Link
          key={`${h.meetingId}-${h.n}`}
          href={`/meetings/${h.meetingId}#l${h.n}`}
          className="-mx-[14px] flex items-start gap-[18px] rounded-xl px-[14px] py-4 hover:bg-sel/55 max-[900px]:flex-col max-[900px]:gap-1"
        >
          <span className="w-[230px] shrink-0 [overflow-wrap:anywhere]">
            <span className="block font-semibold">
              <bdi>{shown(h.title)}</bdi>
            </span>
            <span className="text-sm text-dim">
              {dayName(h.day, now, lang, strings)}
              {h.at !== null && `, ${mmss(h.at)}`}
            </span>
          </span>
          <span dir={dirOf(h.text)} className="min-w-0 flex-1 text-start [overflow-wrap:anywhere]">
            <span className="block text-sm text-dim">
              <bdi>{speakerName(h.who, strings)}</bdi>
            </span>
            <span className="line-clamp-3 text-[17px]">
              <Marked text={h.text} words={words} />
            </span>
          </span>
        </Link>
      ))}
    </section>
  );
}

type Query = { q?: string | string[]; kind?: string | string[]; who?: string | string[] };

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const { q, kind, who } = await searchParams;
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const strings = lang === "he" ? he : en;
  const t = strings.library;
  const words = typeof q === "string" ? unmarked(q).trim().slice(0, 100) : "";
  const meetings = libraryRows();
  const params = new URLSearchParams();
  if (typeof kind === "string") params.set("kind", kind);
  for (const w of [who ?? []].flat()) params.append("who", w);
  const filter = picked(meetings, params);
  const chosen = filter.kind !== null || filter.who.length > 0;
  const only = chosen ? meetings.filter((m) => matches(m, filter)).map((m) => m.id) : undefined;
  // Only the people named in some meeting are offered, by name.
  const named = new Set(meetings.flatMap((m) => m.people));
  const all = listMembers();
  const members = all.filter((m) => named.has(m.id)).map((m) => ({ id: m.id, name: memberName(m, all) }));
  const filterRows = meetings.map(({ kind, people }) => ({ kind, people }));
  const live = getMode() === "live";
  const next = words ? null : await nextMeeting();
  // The newest open question, never one from a 1:1: the screen may be shared.
  const open = next ? openQuestions().find((p) => p.meetingKind !== "oneonone") : undefined;
  const lineOf = open ? { meetingId: open.meetingId, line: open.line, title: open.title, text: open.text } : null;
  return (
    <div className="w-full max-w-[1180px] px-11 pt-7 pb-12 max-[900px]:px-4">
      <div className="flex flex-wrap items-center gap-[14px]">
        <h1 className="m-0 flex-1 text-[30px] font-semibold leading-[1.2] tracking-[-0.015em]">{t.title}</h1>
        {meetings.length > 0 && <Search words={words} />}
        <RecordNow live={live} today={today()} />
      </div>
      <div className="mt-3 flex flex-col empty:hidden">
        <DemoNotice />
      </div>
      {!words && <NextCard next={next} carry={lineOf} />}
      <div className="mt-6 empty:hidden">
        <Filters rows={filterRows} members={members} />
      </div>
      {words ? (
        <Found words={words} only={only} lang={lang} />
      ) : meetings.length === 0 ? (
        <HowItGoes lang={lang} />
      ) : (
        <>
          <Library
            today={today()}
            lang={lang}
            rows={meetings.map((m) => ({
              id: m.id,
              title: m.title,
              day: m.day,
              time: m.time,
              kind: m.kind,
              people: m.people,
              seconds: m.seconds,
              next: m.next,
              speakers: m.speakers,
              counts: m.counts,
              toCheck: m.toCheck,
              toName: m.toName,
              strip: stripOf(m),
            }))}
          />
          <details className="mt-8">
            <summary className="min-h-11 font-medium">{t.openItems}</summary>
            <div className="mt-3">
              <FollowUp lang={lang} title={t.forNext} empty={<p className="text-dim">{t.nothingOpen}</p>} />
            </div>
          </details>
        </>
      )}
      <div className="mt-8">
        <NewMeetingButton
          live={live}
          today={today()}
          members={all.filter((m) => m.active).map((m) => ({ id: m.id, name: memberName(m, all) }))}
        />
      </div>
    </div>
  );
}

/** Only before the first meeting: afterwards the meetings show it themselves. */
function HowItGoes({ lang }: { lang: Lang }) {
  const { steps } = (lang === "he" ? he : en).library;
  return (
    <ol className="grid gap-x-8 gap-y-4 px-1 pt-4 sm:grid-cols-3">
      {[steps.record, steps.names, steps.summary].map(([title, text], i) => (
        <li key={title}>
          <p className="font-medium">
            {i + 1}. {title}
          </p>
          <p className="text-dim">{text}</p>
        </li>
      ))}
    </ol>
  );
}
