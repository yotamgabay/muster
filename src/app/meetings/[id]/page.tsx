import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Fold, Panel } from "@/components/ui";
import { countProposed } from "@/lib/brain/store";
import { addDays, formatDay, toDay, today, weekday } from "@/lib/dates";
import { getMode, getSettings, listMembers, listSprints } from "@/lib/db";
import { assigneeOf, type Bucket, bucketOf, isMe, leadOf } from "@/lib/meetings/mine";
import { draftOf, RATE, soundBytes } from "@/lib/meetings/recording";
import {
  getMeeting,
  getRecording,
  guessPeople,
  jobView,
  listDismissed,
  listGuests,
  listLines,
  listPoints,
  listTeamWords,
  listTopics,
  listVoices,
  memberName,
  ownerWarning,
  pointEvents,
  savedNote,
  taskMarks,
  voiceName,
  voiceRemembered,
} from "@/lib/meetings/store";
import { foldName } from "@/lib/names";
import { SAMPLE_HREF } from "@/lib/sample-link";
import type { MeetingLine, MeetingPoint, PointKind } from "@/lib/types";
import { findWhen } from "@/lib/when";
import { Check } from "../bar";
import { BETWEEN, type Doc, fileName, type Lang, labelsFor, toHtml, toMarkdown } from "../document";
import { FollowUp } from "../follow-up";
import { Marked } from "../marked";
import { AddPoint, type Row } from "../points";
import { dirOf, shown, stamp } from "../shared";
import { WhoAmI } from "../who-am-i";
import { ChangeMenu } from "./change-menu";
import { Deleting } from "./deleting";
import { Find } from "./find";
import { FixLines } from "./fix";
import { JiraTasks } from "./jira-tasks";
import { lanes, markers } from "./lanes";
import { Again, RecordingPanel } from "./recording";
import { Rename } from "./rename";
import {
  Columns,
  Header,
  type Person,
  type PointData,
  Screen,
  type SectionData,
  Sections,
  Summary,
  type TaskData,
  Tasks,
} from "./review";
import { Share } from "./share";
import { Sound } from "./sound";
import { SummaryOffer } from "./summarise";
import { Timeline } from "./timeline";
import { Voices } from "./voices";
import { FixWords } from "./words";

type Props = { params: Promise<{ id: string }> };
const find = async (params: Props["params"]) => {
  const { id } = await params;
  return /^[1-9]\d{0,9}$/.test(id) ? getMeeting(Number(id)) : null;
};
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await find(params))?.title ?? "Meeting" };
}

/** The longest things a voice said are the easiest to recognise someone by. */
function quotes(lines: MeetingLine[], voiceId: number) {
  const own = lines.filter((l) => l.voiceId === voiceId).sort((a, b) => b.text.length - a.text.length);
  const texts = new Set<string>();
  return own
    .filter((l) => !texts.has(l.text) && texts.add(l.text))
    .slice(0, 2)
    .map((l) => ({ text: l.text.slice(0, 240), at: l.at }));
}

const POINT_LABEL: Record<PointKind, string> = {
  todo: "To do",
  decision: "Decided",
  change: "To change",
  question: "Open question",
};
/** The chip on a transcript line: a 1:1 reads "Agreed" and "Follow up". */
const pointLabel = (k: PointKind, oneOnOne: boolean): string => {
  if (oneOnOne && k === "decision") return "Agreed";
  if (oneOnOne && k === "question") return "Follow up";
  return POINT_LABEL[k];
};

function TranscriptLines({
  lines,
  names,
  unchecked,
  word,
  points,
  sound,
  fixable,
  oneOnOne,
}: {
  lines: MeetingLine[];
  names: Map<number, string>;
  /** The voices whose names are only suggested, so each of their lines is marked. */
  unchecked: Set<number>;
  /** "not checked" in the meeting's language. */
  word: string;
  points: MeetingPoint[];
  sound: boolean;
  /** Each name opens the dialog that changes who said the line; see fix.tsx. */
  fixable: boolean;
  oneOnOne: boolean;
}) {
  const kinds = Map.groupBy(points, (p) => p.line);
  const timed = lines.some((l) => l.at !== null);
  return (
    <ol
      id="transcript"
      dir={dirOf(lines.map((l) => l.text).join(" "))}
      className={`group/lines ${timed ? "[--cols:8.5rem_3.75rem_minmax(0,1fr)]" : "[--cols:8.5rem_minmax(0,1fr)]"}`}
    >
      {lines.map((l, i) => {
        const who = names.get(l.voiceId) ?? "";
        const mark = unchecked.has(l.voiceId);
        const same =
          who === names.get(lines[i - 1]?.voiceId ?? 0) && mark === unchecked.has(lines[i - 1]?.voiceId ?? 0);
        const time = l.at === null ? "" : stamp(l.at);
        return (
          <li
            key={l.n}
            id={`l${l.n}`}
            tabIndex={-1}
            data-who={who}
            data-voice={l.voiceId}
            data-from={l.at ?? undefined}
            // Off-screen lines are not laid out, so a two-hour transcript opens at once.
            className={`group/line grid scroll-mt-16 grid-cols-[auto_minmax(0,1fr)] gap-x-4 rounded-md px-2 py-1 outline-none [contain-intrinsic-size:auto_2.5rem] [content-visibility:auto] md:grid-cols-(--cols) data-picked:bg-sel data-now:bg-good-soft target:bg-warn-soft focus:bg-warn-soft ${same ? "" : "mt-2 first:mt-0"}`}
          >
            {/* The same person going on needs no second name, unless the lines between are hidden. It shows when the line is
                hovered or focused, and stays clickable while hidden. */}
            <span
              className={`truncate font-medium ${same ? "max-md:hidden md:opacity-0 group-hover/line:opacity-100 group-focus-within/line:opacity-100 group-data-found/lines:visible group-data-found/lines:block group-data-found/lines:opacity-100" : ""}`}
            >
              {fixable ? (
                <button
                  type="button"
                  data-fix={l.n}
                  aria-label={`${who}${mark ? `, ${word}` : ""}: Change who said line ${l.n}`}
                  className="max-w-full truncate text-start hover:underline"
                >
                  <bdi>{who}</bdi>
                </button>
              ) : (
                <bdi>{who}</bdi>
              )}
              {mark && (
                <span
                  className={`text-sm font-normal text-dim ${same ? "hidden group-data-found/lines:block" : "block"}`}
                >
                  {word}
                </span>
              )}
            </span>
            {timed &&
              (sound && time ? (
                <button
                  type="button"
                  data-at={l.at}
                  aria-label={`Play from ${time}`}
                  className="self-start justify-self-start text-sm leading-[1.6] tabular-nums text-dim underline underline-offset-2 hover:text-ink data-on:font-medium data-on:text-ink"
                >
                  {time}
                </button>
              ) : (
                <span className="text-sm leading-[1.6] tabular-nums text-dim">{time}</span>
              ))}
            <div className="max-w-[72ch] max-md:col-span-2 [overflow-wrap:anywhere]">
              <bdi data-text dir={dirOf(l.text)}>
                {shown(l.text)}
              </bdi>
              {[...new Set(kinds.get(l.n)?.map((p) => p.kind))].map((k) => (
                <span key={k} className="ms-2 inline-block rounded-sm bg-sunk px-1.5 text-sm">
                  {pointLabel(k, oneOnOne)}
                </span>
              ))}
              <a
                href={`#l${l.n}`}
                className="ms-2 hidden text-sm text-dim underline underline-offset-2 hover:text-ink group-data-found/lines:inline"
              >
                Show around it
              </a>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Step({
  n,
  title,
  note,
  done,
  children,
}: {
  n: number;
  title: string;
  note?: string;
  done?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="py-6 first:pt-0 last:pb-0">
      <div className="mb-4 flex items-start gap-3">
        <span
          aria-hidden
          className={`grid size-7 shrink-0 place-items-center rounded-full font-medium ${done ? "bg-good-soft" : "bg-sunk"}`}
        >
          {done ? <Check /> : n}
        </span>
        <div>
          <h2 className="text-lg font-bold leading-7">{title}</h2>
          {note && <p className="text-sm text-dim">{note}</p>}
        </div>
      </div>
      <div className="sm:ps-10">{children}</div>
    </li>
  );
}
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-5 first:pt-0 last:pb-0">
      <h3 className="mb-3 font-medium">{title}</h3>
      {children}
    </section>
  );
}

export default async function MeetingPage({ params }: Props) {
  const m = await find(params);
  if (!m) notFound();
  // The data this page was drawn from. Its requests carry it back, and the server refuses them if it has changed.
  const from = getMode();
  const members = listMembers();
  const voices = listVoices(m.id);
  const guests = listGuests();
  const lines = listLines(m.id);
  const points = listPoints(m.id);
  const names = new Map(voices.map((v) => [v.id, voiceName(v, members)]));
  const unnamed = voices.filter((v) => !v.memberId && !v.name).length;
  const suggested = voices.filter((v) => !!v.suggested).length;
  const unchecked = new Set(voices.filter((v) => v.suggested).map((v) => v.id));
  const at = new Map(lines.map((l) => [l.n, l.at]));
  // Whose each task is: the lead's, someone else's, or nobody's (see lib/meetings/mine.ts).
  const me = leadOf(getSettings().me, members);
  const assignee = (p: MeetingPoint) => {
    const v = p.voiceId === null ? undefined : voices.find((x) => x.id === p.voiceId);
    return assigneeOf(p, v && { memberId: v.memberId, name: v.name, suggested: !!v.suggested });
  };
  const bucket = (p: MeetingPoint): Bucket => bucketOf(p, assignee(p), me);
  const who = (p: MeetingPoint) => {
    if (p.kind !== "todo") return "";
    if (bucket(p) === "mine" && me) return me.name;
    if (p.mine === false && isMe(assignee(p), me)) return "";
    if (p.voiceId !== null) {
      const name = names.get(p.voiceId) || "";
      return name && voices.some((v) => v.id === p.voiceId && v.suggested) ? `${name}, not checked` : name;
    }
    const owner = members.find((x) => x.id === p.memberId);
    return (owner && memberName(owner, members)) || p.owner;
  };
  // The calendar button shows once a Google client ID is saved, and always on sample data (where it is never sent).
  // A mark stays after disconnecting, so it is shown whether or not the button is.
  const calendarOn = from === "demo" || !!getSettings().googleClientId;
  const calendarMarks = new Map(pointEvents(m.id).map((e) => [e.pointId, e]));
  const calendarFor = (p: MeetingPoint): Row["calendar"] => {
    if (!["todo", "question", "change"].includes(p.kind)) return undefined;
    const mark = calendarMarks.get(p.id);
    if (!calendarOn && !mark?.url) return undefined;
    const [day = "", time = ""] = (mark?.at ?? "").split(" ");
    return { url: mark?.url ?? "", when: day && time ? `${formatDay(day)} ${time}` : "", day: m.day };
  };
  // A point's day: the calendar event's, else the due day the summary read from the words said, else the day its own words name, else none.
  const dayOf = (p: MeetingPoint) => {
    const [calendarDay = ""] = (calendarMarks.get(p.id)?.at ?? "").split(" ");
    return calendarDay || p.due || findWhen(p.text, m.day).day || "";
  };
  const tickets = new Map(
    taskMarks(m.id, from)
      .filter((t) => t.key)
      .map((t) => [t.pointId, { key: t.key, url: from === "demo" ? SAMPLE_HREF : t.url }]),
  );
  const job = jobView(m.id);
  const running = job?.state === "running";
  // The team's correct spellings are not marked as mistakes, and the summary and points can be fixed word by word.
  const known = listTeamWords().map((w) => w.word);
  const voiceNames = [...new Set(names.values())];
  // The names that only a suggested voice has: Who is talking marks them as not checked.
  const onlySuggested = voiceNames.filter((p) => voices.every((v) => v.suggested || names.get(v.id) !== p));
  const rec = getRecording(m.id);
  const writing = rec?.state === "working";
  // Words are underlined only where a click on them can open Fix word: not while the transcript or a summary is being written.
  const fixable = writing || running ? undefined : known;
  // Before the first transcript is there, its words are shown while the names are worked out.
  const draft = writing && !lines.length ? draftOf(m.id) : undefined;
  // A suggested name is offered marked, under a key of its own, so it neither hides a confirmed voice of its member
  // nor is hidden by one.
  const offers = [
    ...new Map(
      voices.map((v) => {
        const name = voiceName(v, members);
        return [
          v.suggested ? `s${v.id}` : (v.memberId ?? name),
          { id: v.id, name: v.suggested && name ? `${name}, not checked` : name, suggested: !!v.suggested },
        ] as const;
      }),
    ).values(),
  ];
  // Who can be given a task: the voices' names, then active team members that no confirmed voice stands for.
  // While the transcript is written again the voices are about to be replaced, so none of them is offered.
  const choices = [
    ...(writing ? [] : offers.map((o) => ({ value: `v${o.id}`, name: o.name }))),
    ...members
      .filter(
        (m) =>
          m.active &&
          (writing ||
            !voices.some(
              (v) => !v.suggested && (v.memberId === m.id || (!v.memberId && v.name === memberName(m, members))),
            )),
      )
      .map((m) => ({ value: `m${m.id}`, name: memberName(m, members) })),
    ...guests
      .filter((g) => writing || !voices.some((v) => !v.suggested && v.guestId === g.id))
      .map((g) => ({ value: `g${g.id}`, name: g.name })),
  ];
  // Names the lead can pick as themselves: active members and guests.
  const pickable = [
    ...new Set([...members.filter((x) => x.active).map((x) => memberName(x, members)), ...guests.map((g) => g.name)]),
  ];
  const warn = ownerWarning(m.id);
  const bytes = soundBytes(m.id);
  // A failed or stopped transcribing again keeps the old lines, and they still play.
  const kept = rec?.state === "failed" && lines.length > 0;
  const sound = (rec?.state === "done" || kept) && bytes > 0;
  const dir = dirOf(
    [m.summary, ...points.map((p) => p.text)].join(" ") || lines.map((l) => l.text).join(" ") || m.title,
  );
  // The document follows the meeting's direction: a Hebrew meeting has Hebrew headings and date.
  const lang: Lang = dir === "rtl" ? "he" : "en";
  const oneOnOne = m.kind === "oneonone";
  const L = labelsFor(lang, oneOnOne);
  // Who a 1:1 is with: the member's name now, else the name kept when they were deleted.
  const withMember = members.find((x) => x.id === m.withId);
  const withName = withMember ? memberName(withMember, members) : (m.withName ?? "");
  // What the Copy and Download buttons give: the summary and the lists, never the transcript.
  const doc: Doc = {
    lang,
    title: m.title,
    oneOnOne,
    day: m.day,
    people: [
      ...new Set(
        voices
          .filter((v) => v.memberId !== null || v.name)
          .map((v) => (names.get(v.id) ?? "") + (v.suggested ? ", not checked" : "")),
      ),
    ],
    summary: m.summary,
    // Only a task has a date in the document, as on the screen; a decision or a change is never dated.
    items: points.map((p) => ({
      kind: p.kind,
      text: p.text,
      who: who(p),
      day: p.kind === "todo" ? dayOf(p) : "",
      done: p.done,
    })),
  };
  const markdown = toMarkdown(doc);

  // While the transcript is written again its voices are replaced, so a name typed now would be lost.
  const naming = writing ? (
    <p className="text-dim">The transcript is being written. Name the voices when it is done.</p>
  ) : (
    <Voices
      voices={voices.map((v) => ({
        id: v.id,
        label: v.label || "Unknown voice",
        memberId: v.memberId,
        name: v.memberId === null ? v.name : (names.get(v.id) ?? v.name),
        guestId: v.guestId,
        suggested: !!v.suggested,
        quotes: quotes(lines, v.id),
      }))}
      sound={sound}
      word={L.unchecked}
      team={members.filter((x) => x.active).map((x) => ({ id: x.id, name: memberName(x, members) }))}
      guests={guests.map((g) => ({ id: g.id, name: g.name }))}
      from={from}
    />
  );
  const writer =
    writing && !running ? (
      <p className="text-dim">The transcript is being written. You can get the summary when it is done.</p>
    ) : (
      <SummaryOffer
        key={job?.state ?? "none"}
        meetingId={m.id}
        from={from}
        job={job}
        ask={!(running || writing || !lines.length)}
        preferred={getSettings().summaryModel}
        again={!!m.summary}
        unnamed={unnamed > 0}
        unchecked={suggested > 0}
      />
    );
  // With other teams and in a 1:1, what is still open matters more than how the team works.
  const outside = m.kind === "outside";
  // The task rows, the chips that name an owner, and the decisions, questions and changes: plain data for review.tsx.
  const lineByN = new Map(lines.map((l) => [l.n, l]));
  const voiceById = new Map(voices.map((v) => [v.id, v]));
  const noName = (id: number) => {
    const v = voiceById.get(id);
    return !!v && !v.memberId && !v.name;
  };
  const pointData = (p: MeetingPoint): PointData => {
    const said = p.line === null ? undefined : lineByN.get(p.line);
    const voice = said && voiceById.get(said.voiceId);
    return {
      id: p.id,
      text: p.text,
      line: p.line,
      quote: said
        ? {
            name: voice && !noName(voice.id) ? (names.get(voice.id) ?? "") : "",
            label: voice?.label ?? "",
            unchecked: !!voice?.suggested,
            at: said.at,
            text: said.text,
          }
        : null,
      calendar: calendarFor(p),
      ticket: tickets.get(p.id),
    };
  };
  const inOrder = (a: PointData, b: PointData) =>
    (a.quote?.at ?? Number.MAX_SAFE_INTEGER) - (b.quote?.at ?? Number.MAX_SAFE_INTEGER) || a.id - b.id;
  // Who can be named in the editor: active members, guests, confirmed typed names, and the lead if typed.
  const named = [
    ...members.filter((x) => x.active).map((x) => ({ value: `m${x.id}`, name: memberName(x, members) })),
    ...guests.map((g) => ({ value: `g${g.id}`, name: g.name })),
    ...(writing ? [] : voices)
      .filter((v) => !v.suggested && v.memberId === null && !v.guestId && v.name)
      .map((v) => ({ value: `v${v.id}`, name: v.name })),
    ...(me && me.memberId === null ? [{ value: "me", name: me.name }] : []),
  ].filter((c, i, all) => all.findIndex((x) => foldName(x.name) === foldName(c.name)) === i);
  const firstOf = (name: string) => name.split(" ")[0] ?? name;
  const people: Person[] = named.map((c) => ({
    value: c.value,
    name: named.some((x) => x !== c && firstOf(x.name) === firstOf(c.name)) ? c.name : firstOf(c.name),
  }));
  const whoValue = (p: MeetingPoint): string => {
    const voice = p.voiceId === null ? undefined : voiceById.get(p.voiceId);
    const byName = (name: string) => named.find((c) => foldName(c.name) === foldName(name))?.value;
    let value: string | undefined;
    if (p.mine === true && me) value = me.memberId === null ? byName(me.name) : `m${me.memberId}`;
    else if (p.memberId !== null) value = `m${p.memberId}`;
    else if (p.owner) value = byName(p.owner);
    else if (voice) value = voice.memberId === null ? byName(voice.name) : `m${voice.memberId}`;
    return named.some((c) => c.value === value) ? (value as string) : "keep";
  };
  const UNCHECKED = ", not checked";
  const taskData = (p: MeetingPoint): TaskData => {
    const owned = bucket(p) !== "unassigned";
    // A voice nobody has named owns nothing, so its label is not shown as an owner.
    const label = !owned && p.voiceId !== null && noName(p.voiceId) ? "" : who(p);
    const ownerUnchecked = label.endsWith(UNCHECKED);
    const checked = p.state === "checked";
    // A day the words name stands in until the lead has checked or changed the task.
    const due = p.due ?? (p.original || checked ? null : findWhen(p.text, m.day).day || null);
    const twin = points.find((x) => x.id === p.duplicateOf);
    const flag =
      p.flag === "no_owner" && !owned ? "owner" : p.flag === "possible_duplicate" && twin ? "duplicate" : null;
    return {
      ...pointData(p),
      owner: ownerUnchecked ? label.slice(0, -UNCHECKED.length) : label,
      ownerUnchecked,
      owned,
      who: owned ? whoValue(p) : "",
      checked,
      done: p.done,
      mine: bucket(p) === "mine",
      due,
      flag,
      other: twin?.text ?? "",
    };
  };
  const todos = points.filter((p) => p.kind === "todo");
  const tasks = todos.map(taskData).sort(inOrder);
  const nextDay = (weekDay: number) => addDays(m.day, ((weekDay - weekday(m.day) + 6) % 7) + 1);
  const sprintEnd = listSprints().find((s) => s.state === "active")?.endAt;
  const days = {
    today: today(),
    tomorrow: addDays(m.day, 1),
    thursday: nextDay(4),
    sunday: nextDay(0),
    nextSprint: sprintEnd ? addDays(toDay(new Date(sprintEnd)), 1) : null,
  };
  const add = (kind: PointKind) => (
    <AddPoint
      meetingId={m.id}
      kind={kind}
      oneOnOne={oneOnOne}
      dir={dir}
      choices={kind === "todo" ? choices : undefined}
      from={from}
    />
  );
  // Decisions, then open questions, then what to change. The kind this meeting does not ask for shows only with rows.
  const hidden: PointKind = outside || oneOnOne ? "change" : "question";
  const sections: SectionData[] = (["decision", "question", "change"] as const)
    .filter((kind) => kind !== hidden || m.unwritten === kind || points.some((p) => p.kind === kind))
    .map((kind) => ({
      kind,
      rows: points
        .filter((p) => p.kind === kind)
        .map((p) => ({
          ...pointData(p),
          saved: kind === "decision" && from === "live" && savedNote(p),
          checked: p.state === "checked",
          done: p.done,
        }))
        .sort(inOrder),
      add: add(kind),
      unwritten: m.unwritten === kind,
    }));
  // The timeline: who spoke when, and the tasks, decisions and questions on it.
  const timeline = lanes(lines, names, m.seconds, unchecked);
  const hasReplay = lines.some((l) => l.at !== null) && voices.length > 0;
  const timelineLanes = timeline.lanes.map((l) => ({
    ...l,
    label: voiceById.get(l.voices[0] ?? 0)?.label ?? "",
    unknown: l.voices.every(noName),
  }));
  // One unknown voice is asked about at a time: the one heard first.
  const asked = hasReplay && !writing ? lines.find((l) => noName(l.voiceId))?.voiceId : undefined;
  const ask =
    asked === undefined
      ? null
      : {
          voiceId: asked,
          label: voiceById.get(asked)?.label ?? "",
          guesses: guessPeople(asked),
          remembered: voiceRemembered(asked),
        };
  const namesNote = `${voices.length - unnamed} of ${voices.length} ${voices.length === 1 ? "voice has a name" : "voices have a name"}. Two voices can be the same person.`;

  const proposed = from === "live" ? countProposed(from, m.id) : 0;
  // The screen follows the app's language; the parts not translated yet stay English and left to right.
  const column = (
    <>
      <div dir="ltr" lang="en" className="mb-6 grid gap-4 empty:hidden">
        {/* A new summary that is on its way, or that stopped halfway, is not hidden at the bottom. */}
        {m.summary && job && <Panel title="New summary">{writer}</Panel>}
        {m.summary && (unnamed > 0 || suggested > 0) && (
          <Fold
            title="Who is who?"
            note={
              suggested > 0
                ? `${suggested} suggested ${suggested === 1 ? "name" : "names"} to check`
                : unnamed === 1
                  ? "1 voice has no name"
                  : `${unnamed} voices have no name`
            }
          >
            {naming}
          </Fold>
        )}
        {proposed > 0 && (
          <Link href="/knowledge#proposed" className="text-sm font-medium underline underline-offset-2">
            {proposed} proposed {proposed === 1 ? "note" : "notes"}
          </Link>
        )}
        {!m.summary && (
          <Panel>
            <ol className="divide-y divide-line">
              {unnamed > 0 || suggested > 0 ? (
                <Step n={1} title={suggested > 0 ? "Check the suggested names" : "Who is who?"} note={namesNote}>
                  {naming}
                </Step>
              ) : (
                <Step n={1} title="Every voice has a name" done>
                  <details>
                    <summary className="list-none [&::-webkit-details-marker]:hidden">
                      {voiceNames.map((p, i) => (
                        <span key={p}>
                          {i > 0 && BETWEEN}
                          <bdi>{p}</bdi>
                        </span>
                      ))}
                      <span className="ms-3 text-sm text-dim underline underline-offset-2">Change</span>
                    </summary>
                    <div className="mt-5">{naming}</div>
                  </details>
                </Step>
              )}
              <Step
                n={2}
                title={running ? "Writing the summary" : "Get the summary"}
                note={
                  oneOnOne
                    ? "The main points, who does what, what was agreed and what to follow up."
                    : `The main points, who does what, what was decided and what ${outside ? "is still open" : "to change"}.`
                }
              >
                {writer}
              </Step>
            </ol>
          </Panel>
        )}
      </div>
      {m.summary && (
        <Summary
          meetingId={m.id}
          text={m.summary}
          missed={m.missed}
          from={from}
          view={
            <p
              dir={dirOf(m.summary)}
              className="mt-1 max-w-[64ch] whitespace-pre-line text-[18px] leading-[1.55] rtl:me-auto rtl:ms-0"
            >
              {fixable ? (
                <Marked text={m.summary} known={fixable} />
              ) : (
                <bdi dir={dirOf(m.summary)}>{shown(m.summary)}</bdi>
              )}
            </p>
          }
        />
      )}
      <Tasks
        meetingId={m.id}
        tasks={tasks}
        people={people}
        days={days}
        voices={timeline.lanes.map((l) => l.name)}
        oneOnOne={oneOnOne}
        from={from}
        known={fixable}
        unread={!!m.tasksUnread}
        unwritten={m.unwritten === "todo"}
        writing={!!job || writing}
        whoAmI={
          !me && tasks.length > 0 ? (
            <div dir="ltr" lang="en">
              <WhoAmI from={from} names={pickable} />
            </div>
          ) : null
        }
        add={add("todo")}
      />
      <Sections
        meetingId={m.id}
        sections={sections}
        voices={timeline.lanes.map((l) => l.name)}
        oneOnOne={oneOnOne}
        from={from}
        known={fixable}
        writing={!!job || writing}
        removed={listDismissed(m.id).length}
      />
    </>
  );
  const transcript = (
    <div dir="ltr" lang="en">
      <Panel>
        <div className="sticky top-0 z-10 -mx-4 mb-3 flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2 sm:-mx-5 sm:px-5">
          {sound && <Sound meetingId={m.id} controls={!hasReplay} />}
          <Find people={voiceNames} unchecked={onlySuggested} />
        </div>
        <TranscriptLines
          lines={lines}
          names={names}
          unchecked={unchecked}
          word={L.unchecked}
          points={points}
          sound={sound}
          fixable={!writing}
          oneOnOne={oneOnOne}
        />
        {!writing && <FixLines meetingId={m.id} voices={offers} from={from} />}
      </Panel>
    </div>
  );
  const fill = !writing && lines.length > 0;

  // What is used less often, behind the header's menu button.
  const changes = (
    <div className="divide-y divide-line">
      <Part title="Name and kind">
        <Rename
          key={`${m.title}\n${m.kind}\n${m.withId ?? ""}`}
          meetingId={m.id}
          title={m.title}
          kind={m.kind}
          withId={m.withId ?? null}
          members={members
            .filter((x) => x.active || x.id === m.withId)
            .map((x) => ({ id: x.id, name: memberName(x, members) }))}
          from={from}
        />
      </Part>
      {m.summary && !unnamed && !suggested && <Part title="Who is who?">{naming}</Part>}
      {m.summary && <Part title="Write the summary again">{writer}</Part>}
      {sound && rec?.state === "done" && (
        <Part title="Transcribe again">
          <p className="mb-3 max-w-[70ch] text-dim">
            Use this when voices are mixed up. It replaces the transcript, its names and what was written from it.
          </p>
          <Again rec={rec} warn={warn} from={from} label="Transcribe again" />
        </Part>
      )}
      <Deleting meetingId={m.id} sound={sound} from={from} />
    </div>
  );

  return (
    <Screen key={from} fill={fill}>
      <Header
        title={shown(m.title)}
        day={m.day}
        today={today()}
        seconds={m.seconds}
        withName={oneOnOne ? withName : ""}
        tasks={
          lines.length
            ? tasks.map((k) => ({ id: k.id, line: k.line, at: k.quote?.at ?? null, checked: k.checked }))
            : []
        }
      >
        {(m.summary || points.length > 0) && (
          <Share key={markdown} markdown={markdown} html={toHtml(doc)} file={fileName(m.title, m.day)} />
        )}
        {points.length > 0 && !oneOnOne && <JiraTasks meetingId={m.id} from={from} />}
        <ChangeMenu key={rec?.state}>{changes}</ChangeMenu>
      </Header>
      <div className="grid gap-4 px-8 empty:hidden">
        {rec && rec.state !== "done" && !(kept && !bytes) && (
          <div dir="ltr" lang="en">
            <RecordingPanel rec={rec} seconds={bytes / 2 / RATE} warn={warn} kept={kept} from={from} draft={draft}>
              <FollowUp title="From earlier meetings" meeting={m} />
            </RecordingPanel>
          </div>
        )}
        {!writing && (
          <div dir="ltr" lang="en" className="empty:hidden">
            <FixWords meetingId={m.id} from={from} />
          </div>
        )}
        {hasReplay && (
          <Timeline
            lanes={timelineLanes}
            end={timeline.end}
            marks={markers(points, lines)}
            lineOf={Object.fromEntries(points.map((p) => [p.id, p.line]))}
            topics={listTopics(m.id)}
            sound={sound}
            from={from}
            ask={ask}
          />
        )}
      </div>
      {lines.length > 0 && <Columns left={column} right={transcript} fill={fill} />}
    </Screen>
  );
}
