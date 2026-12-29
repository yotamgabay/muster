import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import { Tabs } from "@/components/tabs";
import { Fold, PageHead, Panel } from "@/components/ui";
import { countProposed } from "@/lib/brain/store";
import { formatDay } from "@/lib/dates";
import { getMode, getSettings, listMembers } from "@/lib/db";
import { assigneeOf, type Bucket, bucketOf, isMe, leadOf } from "@/lib/meetings/mine";
import { draftOf, RATE, soundBytes } from "@/lib/meetings/recording";
import {
  getMeeting,
  getRecording,
  jobView,
  listGuests,
  listLines,
  listPoints,
  listTeamWords,
  listVoices,
  memberName,
  ownerWarning,
  pointEvents,
  taskMarks,
  voiceName,
} from "@/lib/meetings/store";
import { SAMPLE_HREF } from "@/lib/sample-link";
import type { MeetingLine, MeetingPoint, PointKind } from "@/lib/types";
import { findWhen } from "@/lib/when";
import { Check } from "../bar";
import {
  BETWEEN,
  type Doc,
  fileName,
  type Lang,
  labelsFor,
  localeOf,
  longDay,
  named,
  toHtml,
  toMarkdown,
} from "../document";
import { FollowUp } from "../follow-up";
import { Marked } from "../marked";
import { AddPoint, Points, type Row } from "../points";
import { apart, dirOf, KIND_LABEL, length, shown, stamp } from "../shared";
import { WhoAmI } from "../who-am-i";
import { ChangeMenu } from "./change-menu";
import { Deleting } from "./deleting";
import { Find } from "./find";
import { FixLines } from "./fix";
import { JiraTasks } from "./jira-tasks";
import { lanes, markers } from "./lanes";
import { Again, RecordingPanel } from "./recording";
import { Rename } from "./rename";
import { Replay } from "./replay";
import { Share } from "./share";
import { Sound } from "./sound";
import { SummaryOffer } from "./summarise";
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

const ADD_LABEL: Record<PointKind, string> = {
  todo: "Add a task",
  decision: "Add a decision",
  change: "Add a change",
  question: "Add a question",
};

/** The longest things a voice said are the easiest to recognise someone by. */
function quotes(lines: MeetingLine[], voiceId: number) {
  const own = lines.filter((l) => l.voiceId === voiceId).sort((a, b) => b.text.length - a.text.length);
  const texts = new Set<string>();
  return own
    .filter((l) => !texts.has(l.text) && texts.add(l.text))
    .slice(0, 2)
    .map((l) => ({ text: l.text.slice(0, 240), at: l.at }));
}

/** A 1:1 asks for what was agreed and for follow-ups, not for decisions and open questions. */
const ONE_ADD_LABEL: Record<PointKind, string> = {
  ...ADD_LABEL,
  decision: "Add an agreed point",
  question: "Add a follow-up",
};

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
            className={`group/line grid scroll-mt-40 grid-cols-[auto_minmax(0,1fr)] gap-x-4 rounded-md px-2 py-1 outline-none [contain-intrinsic-size:auto_2.5rem] [content-visibility:auto] sm:scroll-mt-24 md:grid-cols-(--cols) data-now:bg-good-soft target:bg-warn-soft focus:bg-warn-soft ${same ? "" : "mt-2 first:mt-0"}`}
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
/** A part of the summary document: a heading and a thin rule, no card. */
function Section({ title, nested, children }: { title: string; nested?: boolean; children: ReactNode }) {
  const Tag = nested ? "h4" : "h3";
  return (
    <section className={nested ? "mt-6 first-of-type:mt-0" : "mt-6 border-t border-line pt-6"}>
      <Tag className={nested ? "mb-2 text-sm font-medium text-dim" : "mb-3 text-lg font-bold"}>{title}</Tag>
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
  // Only a task with no calendar event shows its day in the list; the document has it either way.
  const row = (p: MeetingPoint): Row => {
    const time = p.line === null ? null : at.get(p.line);
    const calendar = calendarFor(p);
    const day = dayOf(p);
    return {
      id: p.id,
      text: p.text,
      who: named(who(p), L),
      done: p.done,
      source:
        time === undefined || p.line === null ? null : { href: `#l${p.line}`, time: time === null ? "" : stamp(time) },
      calendar,
      ticket: tickets.get(p.id),
      due: p.kind === "todo" && !calendar?.url && day ? formatDay(day, undefined, localeOf(lang)) : undefined,
      // Only a task has an owner to claim: decisions, questions and changes get no Mine button.
      mine: p.kind === "todo" ? bucketOf(p, assignee(p), me) === "mine" : undefined,
    };
  };
  const job = jobView(m.id);
  const running = job?.state === "running";
  // The team's correct spellings are not marked as mistakes, and the summary and points can be fixed word by word.
  const known = listTeamWords().map((w) => w.word);
  const people = [...new Set(names.values())];
  // The names that only a suggested voice has: Who is talking marks them as not checked.
  const onlySuggested = people.filter((p) => voices.every((v) => v.suggested || names.get(v.id) !== p));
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
  const questions = outside || oneOnOne;
  const last: PointKind = questions ? "question" : "change";
  const other: PointKind = questions ? "change" : "question";
  const addLabel = oneOnOne ? ONE_ADD_LABEL : ADD_LABEL;
  const group = (kind: PointKind, nested = false) => {
    const rowsIn = (b?: Bucket) =>
      points.filter((p) => p.kind === kind && (b === undefined || bucket(p) === b)).map(row);
    // Action items: the lead's first, then unassigned, then others'. Only the lead's can be ticked.
    const parts: [Bucket | undefined, string, boolean][] =
      kind === "todo"
        ? [
            ["mine", "", true],
            ["unassigned", L.unassigned, false],
            ["others", L.others, false],
          ]
        : [[undefined, "", kind !== "decision"]];
    return (
      <Section title={L[kind]} nested={nested}>
        {kind === "todo" && !!m.tasksUnread && (
          <p dir="ltr" className="mb-2 w-fit rounded-md bg-warn-soft px-2 py-0.5 text-sm">
            {`${points.some((p) => p.kind === "todo") ? "Some tasks" : "The tasks"} could not be read. Check the transcript.${job || writing ? "" : " Write the summary again from ⋯."}`}
          </p>
        )}
        {m.unwritten === kind && (
          <p dir="ltr" className="mb-2 w-fit rounded-md bg-warn-soft px-2 py-0.5 text-sm">
            {job || writing ? "Could not be written" : "Could not be written. Write the summary again from ⋯."}
          </p>
        )}
        {kind === "todo" && !me && points.some((p) => p.kind === "todo") && <WhoAmI from={from} names={pickable} />}
        {parts.map(([b, heading, tick]) => {
          const rows = rowsIn(b);
          if (!rows.length) return null;
          return heading ? (
            <Fragment key={heading}>
              <h4 className="mb-2 mt-4 text-sm text-dim">{heading}</h4>
              <div className="text-sm text-dim">
                <Points tick={tick} remove rows={rows} dir={dir} from={from} known={fixable} />
              </div>
            </Fragment>
          ) : (
            <Fragment key="own">
              <Points tick={tick} remove rows={rows} dir={dir} from={from} known={fixable} />
            </Fragment>
          );
        })}
        <AddPoint
          meetingId={m.id}
          kind={kind}
          label={addLabel[kind]}
          dir={dir}
          choices={kind === "todo" ? choices : undefined}
          from={from}
        />
      </Section>
    );
  };
  // Replay: who spoke when, and the decisions and tasks on that timeline.
  const timeline = lanes(lines, names, m.seconds, unchecked);
  const pointWho = new Map(points.map((p) => [p.id, who(p)]));
  const marks = markers(points, lines, timeline.end).map((mk) => ({ ...mk, who: named(pointWho.get(mk.id) ?? "", L) }));
  const hasReplay = lines.some((l) => l.at !== null) && voices.length > 0;
  const replayLines = lines.map((l) => ({
    n: l.n,
    at: l.at,
    who: names.get(l.voiceId) ?? "",
    text: l.text,
    unchecked: unchecked.has(l.voiceId),
  }));
  const namesNote = `${voices.length - unnamed} of ${voices.length} ${voices.length === 1 ? "voice has a name" : "voices have a name"}. Two voices can be the same person.`;

  const proposed = from === "live" ? countProposed(from, m.id) : 0;
  // Only the content follows the meeting's language. Panels, headings and buttons stay left to right.
  const summaryTab = (
    <div className="grid gap-4">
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
                    {people.map((p, i) => (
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
        <Link
          href="/knowledge#proposed"
          className="mx-auto w-full max-w-3xl text-sm font-medium underline underline-offset-2"
        >
          {proposed} proposed {proposed === 1 ? "note" : "notes"}
        </Link>
      )}
      <article
        dir={dir}
        lang={lang}
        className="mx-auto w-full max-w-3xl rounded-[10px] border border-line bg-panel p-5 sm:p-10"
      >
        <h2 className="text-2xl font-bold leading-tight tracking-tight">
          <bdi>{shown(m.title)}</bdi>
        </h2>
        <p className="mt-1 text-sm text-dim">
          {longDay(m.day, lang)}
          {doc.people.length > 0 && " · "}
          {doc.people.map((p, i) => (
            <Fragment key={p}>
              {i > 0 && BETWEEN}
              <bdi>{named(p, L)}</bdi>
            </Fragment>
          ))}
        </p>
        {m.summary && (
          <Section title={L.summary}>
            <p
              dir={dirOf(m.summary)}
              className="max-w-[75ch] whitespace-pre-line text-base leading-relaxed rtl:me-auto rtl:ms-0"
            >
              {fixable ? (
                <Marked text={m.summary} known={fixable} />
              ) : (
                <bdi dir={dirOf(m.summary)}>{shown(m.summary)}</bdi>
              )}
            </p>
            <p dir="ltr" className="mt-3 text-sm text-dim">
              Written by a language model. Check anything important.
              {m.missed > 0 && ` It could not read ${m.missed === 1 ? "1 part" : `${m.missed} parts`} of the meeting.`}
            </p>
          </Section>
        )}
        {group("decision")}
        {group("todo")}
        <Section title={L.followUps}>
          {group(last, true)}
          {/* Left from before the kind of meeting was changed. */}
          {points.some((p) => p.kind === other) && group(other, true)}
        </Section>
      </article>
    </div>
  );
  const transcript = (
    <Panel>
      <div className="sticky top-0 z-10 -mx-4 mb-3 flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2 sm:-mx-5 sm:px-5">
        {sound && <Sound meetingId={m.id} />}
        <Find people={people} unchecked={onlySuggested} />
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
  );
  const replayPrompt = m.summary ? null : writing ? null : replayWording(running, unnamed, suggested);
  const tabs = [
    { id: "summary", label: "Summary", content: summaryTab },
    ...(hasReplay
      ? [
          {
            id: "replay",
            label: "Replay",
            content: (
              <Replay
                lines={replayLines}
                lanes={timeline}
                markers={marks}
                sound={sound}
                dir={dir}
                prompt={replayPrompt}
              />
            ),
          },
        ]
      : []),
    { id: "transcript", label: "Transcript", content: transcript },
  ];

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
    <Fragment key={from}>
      <PageHead
        title={shown(m.title)}
        sub={[
          oneOnOne && withName ? `1:1 with ${apart(withName)}` : KIND_LABEL[m.kind],
          formatDay(m.day, { weekday: "long", day: "numeric", month: "long" }),
          m.seconds ? length(m.seconds) : "",
          people.length ? (people.length === 1 ? "1 voice" : `${people.length} people`) : "",
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <>
            {points.length > 0 && !oneOnOne && <JiraTasks meetingId={m.id} from={from} />}
            {(m.summary || points.length > 0) && (
              <Share key={markdown} markdown={markdown} html={toHtml(doc)} file={fileName(m.title, m.day)} />
            )}
            <ChangeMenu key={rec?.state}>{changes}</ChangeMenu>
          </>
        }
      />
      <div className="grid gap-4">
        {rec && rec.state !== "done" && !(kept && !bytes) && (
          <RecordingPanel rec={rec} seconds={bytes / 2 / RATE} warn={warn} kept={kept} from={from} draft={draft}>
            <FollowUp title="From earlier meetings" meeting={m} />
          </RecordingPanel>
        )}
        {!writing && <FixWords meetingId={m.id} from={from} />}
        {lines.length > 0 && (
          <Tabs label="Meeting" initial={!m.summary && hasReplay ? "replay" : "summary"} tabs={tabs} />
        )}
      </div>
    </Fragment>
  );
}

/** What the Replay tab says is left before the summary exists. Nothing is left once it is written. */
function replayWording(running: boolean, unnamed: number, suggested: number) {
  if (running) return "Writing the summary";
  if (unnamed > 0) return "Name the voices and get the summary";
  return suggested > 0 ? "Check the suggested names and get the summary" : "Get the summary";
}
