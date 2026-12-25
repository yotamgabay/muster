import type { Metadata } from "next";
import Link from "next/link";
import { Button, Fold, inputClass, PageHead, Panel } from "@/components/ui";
import { formatDay, today } from "@/lib/dates";
import { listMeetings, openTodos, searchLines } from "@/lib/meetings/store";
import type { Meeting } from "@/lib/types";
import { ImportForm } from "./import-form";
import { Points } from "./points";
import { apart, KIND_LABEL, length } from "./shared";

export const metadata: Metadata = { title: "Meetings" };

const FULL = { day: "numeric", month: "short", year: "numeric" } as const;

function HowTo() {
  return (
    <Fold title="How do I get a transcript?" className="mt-4">
      <ol className="max-w-[70ch] list-decimal space-y-1 pl-5">
        <li>Record the meeting with your computer’s own recorder. Tell people that you are recording.</li>
        <li>
          Turn the recording into text with a tool that runs on your computer, such as{" "}
          <a
            href="https://github.com/milomilo777/whisper-transcriber-suite"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            Whisper Transcriber Suite
          </a>
          . Pick its Hebrew model for Hebrew, and turn on speaker labels.
        </li>
        <li>Export it as JSON or SRT, and add the file here.</li>
      </ol>
      <p className="mt-3 text-sm text-dim">A long meeting can take a laptop hours, so let it run overnight.</p>
    </Fold>
  );
}

function Search({ words }: { words: string }) {
  return (
    <form className="flex gap-2">
      <input
        type="search"
        name="q"
        dir="auto"
        defaultValue={words}
        maxLength={100}
        aria-label="Search what was said"
        placeholder="Search what was said"
        className={`${inputClass} sm:w-72`}
      />
      <Button type="submit">Search</Button>
    </form>
  );
}

function Found({ words }: { words: string }) {
  const hits = searchLines(words);
  return (
    <Panel
      title={hits.length ? `“${words}”` : `Nobody said “${words}”`}
      note={hits.length === 50 ? "The 50 most recent places." : undefined}
      actions={
        <Link href="/meetings" className="font-medium underline underline-offset-2">
          Clear
        </Link>
      }
    >
      <ul className="divide-y divide-line">
        {hits.map((h) => (
          <li key={`${h.meetingId}-${h.n}`} className="py-2">
            {/* A plain link: the browser then opens the closed transcript at that line. */}
            <a href={`/meetings/${h.meetingId}#l${h.n}`} className="block hover:underline">
              <span dir="auto" className="line-clamp-3">
                {h.text}
              </span>
              <span className="text-sm text-dim">
                <bdi>{h.title}</bdi>, {formatDay(h.day, FULL)}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function MeetingList({ meetings }: { meetings: Meeting[] }) {
  return (
    <Panel title="All meetings">
      <ul className="divide-y divide-line">
        {meetings.map((m) => (
          <li key={m.id}>
            <Link href={`/meetings/${m.id}`} className="block py-3 hover:underline">
              <span dir="auto" className="block font-medium">
                {m.title}
              </span>
              <span className="text-sm text-dim">
                {[KIND_LABEL[m.kind], formatDay(m.day, FULL), m.seconds ? length(m.seconds) : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const words = typeof q === "string" ? q.trim().slice(0, 100) : "";
  const meetings = listMeetings();
  const todos = openTodos();
  return (
    <>
      <PageHead
        title="Meetings"
        sub="Who said what, what was agreed, and what to change. Everything stays on this computer."
        actions={meetings.length > 0 && <Search key={words} words={words} />}
      />
      {words ? (
        <Found words={words} />
      ) : (
        <>
          {meetings.length > 0 && (
            <div className="mb-4 grid items-start gap-4 lg:grid-cols-2">
              <MeetingList meetings={meetings} />
              <Panel title="Still to do" note={todos.length ? undefined : "Nothing is left over from your meetings."}>
                {todos.length > 0 && (
                  <Points
                    tick
                    remove={false}
                    rows={todos.map((t) => ({
                      id: t.id,
                      text: t.text,
                      done: false,
                      note: [apart(t.who), `${apart(t.title)}, ${formatDay(t.day)}`].filter(Boolean).join(" · "),
                      href: null,
                    }))}
                  />
                )}
              </Panel>
            </div>
          )}
          <Panel title="Add a meeting">
            <ImportForm today={today()} />
          </Panel>
          <HowTo />
        </>
      )}
    </>
  );
}
