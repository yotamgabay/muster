"use client";
import Form from "next/form";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useTeam } from "@/components/shell-context";
import { useStrings } from "@/components/strings";
import type { Lang } from "@/lib/lang";
import type { LibraryRow } from "@/lib/meetings/store";
import { shortNames } from "@/lib/names";
import { voiceColors } from "@/lib/palette";
import { ICON } from "./[id]/timeline";
import { matches, picked } from "./filter";
import { Kept } from "./filters";
import { dayName, type Strip, speakerName } from "./library-data";
import { dirOf, shown, unmarked } from "./shared";

const SHOWN = 10;
const KINDS = ["todo", "decision", "question"] as const;

export type Row = Pick<
  LibraryRow,
  | "id"
  | "title"
  | "day"
  | "time"
  | "kind"
  | "people"
  | "seconds"
  | "next"
  | "speakers"
  | "counts"
  | "toCheck"
  | "toName"
> & { strip: Strip[] };

/** The search field. Typing moves the address, so the results follow without a press; Enter does the same. */
export function Search({ words }: { words: string }) {
  const t = useStrings().library;
  const router = useRouter();
  const [value, setValue] = useState(words);
  // What the address was last asked for: another value of `words` came from a link, such as Clear.
  const sent = useRef(words);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (words === sent.current) return;
    clearTimeout(timer.current);
    sent.current = words;
    setValue(words);
  }, [words]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const type = (next: string) => {
    setValue(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const q = unmarked(next).trim().slice(0, 100);
      sent.current = q;
      const url = new URL(window.location.href);
      if (q) url.searchParams.set("q", q);
      else url.searchParams.delete("q");
      router.replace(`${url.pathname}${url.search}`, { scroll: false });
    }, 250);
  };
  return (
    // Moves within the page like every other link here, so searching never ends a recording.
    <Form action="/meetings" onSubmit={() => clearTimeout(timer.current)} className="w-[380px] max-w-full">
      <input
        type="search"
        name="q"
        dir={value ? dirOf(value) : undefined}
        value={value}
        onChange={(e) => type(e.target.value)}
        maxLength={100}
        aria-label={t.searchAria}
        placeholder={t.searchPh}
        className="h-[46px] w-full rounded-[10px] border border-line bg-panel px-4 text-ink placeholder:text-dim"
      />
      <Kept />
    </Form>
  );
}

/** What the meeting waits for: the first that applies. */
function status(m: Row, t: ReturnType<typeof useStrings>["library"]): { text: string; warn?: true } {
  if (m.next === "transcribing") return { text: t.transcribing };
  if (m.next === "transcript") return { text: t.noTranscript };
  if (m.next === "writing") return { text: t.writing };
  if (m.toCheck) return { text: t.toCheck(m.toCheck), warn: true };
  if (m.toName) return { text: t.toName(m.toName), warn: true };
  if (m.next === "summary") return { text: t.ready };
  return { text: t.allChecked };
}

/**
 * The meetings by day, filtered by kind and by people (see Filters). The whole row is the link.
 * Only the first ten rows show; the rest sit behind a button.
 */
export function Library({ rows, today, lang }: { rows: Row[]; today: string; lang: Lang }) {
  const words = useStrings();
  const t = words.library;
  const team = useTeam();
  const filter = picked(rows, useSearchParams());
  const filtered = rows.filter((r) => matches(r, filter));
  const [more, setMore] = useState(false);
  const listed = more ? filtered : filtered.slice(0, SHOWN);
  const days = [...Map.groupBy(listed, (m) => m.day)];
  const kindName = { todo: words.timeline.task, decision: words.timeline.decision, question: words.timeline.question };

  if (filtered.length === 0) return <p className="mt-8 text-dim">{t.noMeetings}</p>;
  return (
    <div>
      {days.map(([day, meetings]) => (
        <section key={day}>
          <h2 className="mt-8 mb-1.5 text-[15px] font-medium text-dim">{dayName(day, today, lang, words)}</h2>
          {meetings.map((m) => {
            // First names where they are enough. A voice with no name keeps its number: "Voice 4".
            const named = [...new Set(m.speakers.filter((s) => !s.unnamed).map((s) => s.name))];
            const short = shortNames(named);
            const names = m.speakers.map((s) =>
              s.unnamed ? speakerName(s.name, words) : (short[named.indexOf(s.name)] ?? s.name),
            );
            const length = m.seconds
              ? m.seconds < 60
                ? t.seconds(Math.floor(m.seconds))
                : t.minutes(Math.round(m.seconds / 60))
              : "";
            const who = [length, ...new Set(names)].filter(Boolean).join(", ");
            const colors = voiceColors(
              m.strip.map((s) => s.name),
              team,
            );
            const now = status(m, t);
            return (
              <Link
                key={m.id}
                href={`/meetings/${m.id}`}
                className="-mx-[14px] grid grid-cols-[56px_minmax(0,1.3fr)_minmax(0,1fr)_148px_168px] items-center gap-[22px] rounded-xl px-[14px] py-4 hover:bg-sel/55 max-[900px]:grid-cols-[52px_minmax(0,1fr)] max-[900px]:[&>*:nth-child(n+3)]:col-start-2"
              >
                <span className="text-dim">{m.time}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block text-[17px] font-semibold leading-[1.35]">
                    <bdi>{shown(m.title)}</bdi>
                  </span>
                  <span className="text-sm text-dim">
                    <bdi>{who}</bdi>
                  </span>
                </span>
                <svg
                  aria-hidden
                  viewBox="0 0 1000 44"
                  preserveAspectRatio="none"
                  dir="ltr"
                  className="block h-11 w-full"
                >
                  {m.strip.map((s, i) => (
                    <path
                      // biome-ignore lint/suspicious/noArrayIndexKey: the lines never move
                      key={i}
                      d={s.d}
                      stroke={s.unnamed ? "var(--mut)" : colors[i]}
                      strokeWidth={s.width}
                      fill="none"
                    />
                  ))}
                </svg>
                <span className="flex gap-[14px]">
                  {KINDS.filter((k) => m.counts[k]).map((k) => (
                    <span key={k} title={kindName[k]} className="flex items-center gap-[5px] text-[15px]">
                      <svg aria-hidden width="15" height="15" viewBox="0 0 16 16">
                        <path
                          d={ICON[k][0]}
                          fill={ICON[k][1]}
                          stroke={ICON[k][2]}
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span className="sr-only">{kindName[k]}</span>
                      {m.counts[k]}
                    </span>
                  ))}
                </span>
                <span className={`text-sm font-medium ${now.warn ? "text-accent" : "text-dim"}`}>{now.text}</span>
              </Link>
            );
          })}
        </section>
      ))}
      {filtered.length > SHOWN && (
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore(!more)}
          className="mt-3 min-h-9 rounded-lg px-3 text-sm font-medium text-brand hover:underline"
        >
          {more ? t.fewer : t.earlier(filtered.length - SHOWN)}
        </button>
      )}
    </div>
  );
}
