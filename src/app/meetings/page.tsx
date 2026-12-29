import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import type { ReactNode } from "react";
import { Tabs } from "@/components/tabs";
import { Button, Empty, inputClass, PageHead, Panel } from "@/components/ui";
import { formatDay, today } from "@/lib/dates";
import { getMode, listMembers } from "@/lib/db";
import { type Hit, meetingRows, memberName, searchLines } from "@/lib/meetings/store";
import { matches, picked } from "./filter";
import { ClearSearch, Filters, Kept } from "./filters";
import { FollowUp } from "./follow-up";
import { MeetingTable } from "./meeting-table";
import { NewMeetingButton } from "./new-meeting-dialog";
import { dirOf, drawnAt, places, shown, stamp, unmarked } from "./shared";

export const metadata: Metadata = { title: "Meetings" };

const FULL = { day: "numeric", month: "short", year: "numeric" } as const;

function Search({ words }: { words: string }) {
  return (
    // Moves within the page like every other link here, so searching never ends a recording.
    <Form action="/meetings" className="flex gap-2">
      <input
        type="search"
        name="q"
        dir={words ? dirOf(words) : "auto"}
        defaultValue={words}
        maxLength={100}
        aria-label="Search what was said"
        placeholder="Search what was said"
        className={`${inputClass} sm:w-72`}
      />
      <Kept />
      <Button type="submit">Search</Button>
    </Form>
  );
}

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
function Found({ words, only }: { words: string; only?: number[] }) {
  const hits = searchLines(words, 50, only);
  return (
    <Panel
      title={
        <>
          {hits.length ? "" : only ? "No match for " : "Nobody said "}“
          <bdi className="normal-case tracking-normal">{words}</bdi>”
        </>
      }
      note={hits.length === 50 ? "The 50 most recent places." : undefined}
      actions={<ClearSearch />}
    >
      {[...Map.groupBy(hits, (h: Hit) => h.meetingId)].map(([id, lines]) => (
        <section key={id} dir={dirOf(lines.map((l) => l.text).join(" "))} className="mt-6 first-of-type:mt-0">
          <h3 className="mb-1">
            <Link href={`/meetings/${id}`} className="font-medium hover:underline">
              <bdi>{shown(lines[0]?.title ?? "")}</bdi>
            </Link>{" "}
            <bdi className="text-sm text-dim">{formatDay(lines[0]?.day ?? "", FULL)}</bdi>
          </h3>
          <ul className="divide-y divide-line">
            {lines.map((h) => (
              <li key={h.n}>
                <Link href={`/meetings/${id}#l${h.n}`} className="block py-2 hover:underline">
                  <span className="flex gap-2 text-sm text-dim">
                    <bdi>{h.who || "Unknown voice"}</bdi>
                    {h.at !== null && <span>{stamp(h.at)}</span>}
                  </span>
                  <bdi dir={dirOf(h.text)} className="line-clamp-3 max-w-[75ch] text-start">
                    <Marked text={h.text} words={words} />
                  </bdi>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Panel>
  );
}

type Query = { q?: string | string[]; kind?: string | string[]; who?: string | string[] };

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const { q, kind, who } = await searchParams;
  const words = typeof q === "string" ? unmarked(q).trim().slice(0, 100) : "";
  const meetings = meetingRows();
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
  /** A 1:1's person: the member's name now, else the name kept when they were deleted. "" for other kinds. */
  const withNameOf = (m: { kind: string; withId?: number | null; withName?: string }) => {
    if (m.kind !== "oneonone") return "";
    const who = all.find((x) => x.id === m.withId);
    return who ? memberName(who, all) : (m.withName ?? "");
  };
  return (
    <>
      <PageHead
        title="Meetings"
        sub="Who said what, what was agreed, and what to change."
        actions={
          <>
            {meetings.length > 0 && <Search key={words} words={words} />}
            <NewMeetingButton
              live={getMode() === "live"}
              today={today()}
              members={all.filter((m) => m.active).map((m) => ({ id: m.id, name: memberName(m, all) }))}
            />
          </>
        }
      />
      {words ? (
        <>
          <Filters rows={filterRows} members={members} />
          <Found words={words} only={only} />
        </>
      ) : meetings.length === 0 ? (
        <HowItGoes />
      ) : (
        <Tabs
          label="Meetings"
          tabs={[
            {
              id: "meetings",
              label: "Meetings",
              content: (
                <MeetingTable
                  rows={meetings.map((m) => ({
                    id: m.id,
                    title: m.title,
                    kind: m.kind,
                    day: m.day,
                    seconds: m.seconds,
                    next: m.next,
                    people: m.people,
                    withName: withNameOf(m),
                  }))}
                  members={members}
                />
              ),
            },
            {
              id: "open",
              label: "Open items",
              content: <FollowUp title="For your next meeting" empty={<Empty title="Nothing left open" />} />,
            },
          ]}
        />
      )}
    </>
  );
}

const STEPS = [
  ["Record", "Keep working in Troop while people talk. The recording stays on this computer."],
  ["Name the voices", "Troop writes down who said what. You listen and pick a name for each voice."],
  ["Get the summary", "The model you chose writes the summary, the to-do list, the decisions and what to change."],
] as const;
/** Only before the first meeting: afterwards the meetings show it themselves. */
function HowItGoes() {
  return (
    <ol className="grid gap-x-8 gap-y-4 px-1 pt-4 sm:grid-cols-3">
      {STEPS.map(([title, text], i) => (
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
