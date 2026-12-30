"use client";
import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { useTeam } from "@/components/shell-context";
import { useStrings } from "@/components/strings";
import { Button } from "@/components/ui";
import { addDays, formatDay } from "@/lib/dates";
import type { Mode } from "@/lib/db";
import { langDir } from "@/lib/lang";
import { voiceColors } from "@/lib/palette";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import {
  checkTask,
  claimPoint,
  dismissPoint,
  type Result,
  restorePoints,
  saveDecision,
  saveSummary,
  saveTask,
  tickPoint,
  turnIntoTask,
  uncheckTask,
} from "../actions";
import { AddEvent } from "../add-event";
import { Marked } from "../marked";
import { dirOf, shown, stamp } from "../shared";
import { JiraTasks } from "./jira-tasks";
import { type Moment, NOTHING, onMoment, selectMoment } from "./moment";
import { ICON, initials, voiceText } from "./timeline";

/** The line a point was said on. `name` is "" for a voice nobody has named, which reads by its `label`. */
export interface Quote {
  name: string;
  label: string;
  unchecked: boolean;
  at: number | null;
  text: string;
}
export interface PointData {
  id: number;
  text: string;
  line: number | null;
  quote: Quote | null;
  /** Google Calendar, as in points.tsx. Absent = no button. */
  calendar?: { url: string; when: string; day: string; event?: { day: string; time: string } };
  ticket?: { key: string; url: string };
}
export interface TaskData extends PointData {
  /** The name shown, "" when nobody is down for it. */
  owner: string;
  ownerUnchecked: boolean;
  /** False until someone is named: the task cannot be checked before that. */
  owned: boolean;
  /** What saveTask takes for the owner it has now; "" when not owned. */
  who: string;
  checked: boolean;
  done: boolean;
  mine: boolean;
  due: string | null;
  flag: "owner" | "duplicate" | null;
  /** The text of the task this one may repeat. */
  other: string;
}
export interface SectionData {
  kind: "decision" | "question" | "change";
  rows: (PointData & { saved: boolean; checked: boolean; done: boolean })[];
  add: ReactNode;
  unwritten: boolean;
}
export interface Person {
  value: string;
  name: string;
}
/** The days the due chips stand for, from the meeting's day. */
export interface DueDays {
  today: string;
  tomorrow: string;
  thursday: string;
  sunday: string;
  nextSprint: string | null;
}

const useLang = () => (useStrings() === he ? "he" : "en");
const localeOf = (lang: "he" | "en") => (lang === "he" ? "he-IL" : "en-GB");
const LINK = "min-h-8 underline underline-offset-[3px]";
const QUIET = "min-h-11 rounded-[8px] px-[6px] font-medium text-brand";
const WARN = "w-fit rounded-md bg-warn-soft px-2 py-0.5 text-sm";

function useSelected(): number {
  const [id, setId] = useState(0);
  useEffect(() => onMoment((m) => setId(m.id)), []);
  return id;
}
const pick = (p: PointData, play: boolean) => selectMoment({ id: p.id, line: p.line, at: p.quote?.at ?? null, play });

/** Runs a change, and says in the screen's language when it was refused. */
function useAction() {
  const t = useStrings().review;
  const [busy, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const run = (job: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      try {
        const r = await job();
        setFailed(!r.ok);
        if (r.ok) after?.();
      } catch {
        setFailed(true);
      }
    });
  const alert = failed && (
    <p role="alert" className="mt-2 font-medium text-accent">
      {t.notSaved}
    </p>
  );
  return { busy, run, alert };
}

/** Brings the picked point's row into view. The transcript follows on its own, see find.tsx. */
function showRow({ id }: Moment) {
  // After the row has opened.
  setTimeout(() => document.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: "nearest" }), 0);
}

/**
 * The screen reads in the app's language. `fill` makes it the window's height, with columns that scroll apart.
 * `inner` is a screen inside another one's padded part: it takes back that padding, not the page's.
 */
export function Screen({ fill, inner, children }: { fill: boolean; inner?: boolean; children: ReactNode }) {
  const lang = useLang();
  useEffect(() => onMoment(showRow), []);
  return (
    <div
      dir={langDir(lang)}
      lang={lang}
      className={`flex flex-col ${inner ? "-mx-8 min-w-0" : "-mx-4 -mb-10 sm:-mx-6"} ${fill ? "[@media(min-width:901px)_and_(min-height:781px)]:h-dvh" : "pb-10"}`}
    >
      {children}
    </div>
  );
}

export function Columns({ left, right, fill }: { left: ReactNode; right: ReactNode; fill: boolean }) {
  const scroll = fill ? "min-[901px]:overflow-y-auto" : "";
  return (
    <div
      className={`flex min-h-0 gap-10 px-8 max-[900px]:flex-col ${fill ? "flex-1 [@media(min-width:901px)_and_(max-height:780px)]:h-[560px] [@media(min-width:901px)_and_(max-height:780px)]:flex-none" : ""}`}
    >
      <div data-col className={`-ms-[14px] min-w-0 px-[14px] pt-6 pb-10 min-[901px]:flex-[1.15] ${scroll}`}>
        {left}
      </div>
      {/* The transcript's list scrolls by itself, under its title. */}
      <div
        data-col
        className="flex min-h-0 min-w-0 flex-col min-[901px]:flex-1 min-[901px]:border-s min-[901px]:border-line min-[901px]:ps-7"
      >
        {right}
      </div>
    </div>
  );
}

/** A meeting's day as its header says it. */
export function useDate(day: string, today: string): string {
  const t = useStrings().review;
  const lang = useLang();
  if (day === today) return t.today;
  if (day === addDays(today, -1)) return t.yesterday;
  return formatDay(day, { weekday: "long", day: "numeric", month: "long" }, localeOf(lang));
}

/** The arrow back to the list of meetings. */
export function Back() {
  const t = useStrings().review;
  const lang = useLang();
  return (
    <Link
      href="/meetings"
      aria-label={t.allMeetings}
      className="grid size-11 place-items-center rounded-[8px] border border-line"
    >
      <svg
        aria-hidden
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={lang === "he" ? "M7 4l5 5-5 5" : "M11 4L6 9l5 5"} />
      </svg>
    </Link>
  );
}

export function Header({
  title,
  day,
  today,
  seconds,
  withName,
  tasks,
  children,
}: {
  title: string;
  day: string;
  today: string;
  seconds: number;
  /** Who a 1:1 is with, "" for other meetings. */
  withName: string;
  tasks: { id: number; line: number | null; at: number | null; checked: boolean }[];
  children: ReactNode;
}) {
  const strings = useStrings();
  const t = strings.review;
  const selected = useSelected();
  const date = useDate(day, today);
  const sub = [
    date,
    seconds ? strings.timeline.mins(Math.max(1, Math.round(seconds / 60))) : "",
    withName ? t.oneWith(`\u2068${withName}\u2069`) : "",
  ];
  const open = tasks.filter((k) => !k.checked);
  const next = () => {
    const from = tasks.findIndex((k) => k.id === selected);
    const to = open.find((k) => tasks.indexOf(k) > from) ?? open[0];
    if (to) selectMoment({ id: to.id, line: to.line, at: to.at, play: false });
  };
  return (
    <header className="flex flex-wrap items-center gap-4 px-8 pt-[18px] pb-[14px]">
      <Back />
      <div className="min-w-0 flex-[1_1_260px]">
        <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">
          <bdi>{title}</bdi>
        </h1>
        <p className="text-sm text-dim">{sub.filter(Boolean).join(", ")}</p>
      </div>
      {children}
      {open.length > 0 ? (
        <Button kind="primary" onClick={next} className="px-[18px]">
          {t.checkNext}
        </Button>
      ) : (
        tasks.length > 0 && (
          <Link href="/team" className="grid min-h-11 place-items-center rounded-[8px] border border-line px-4">
            {t.seeTeam}
          </Link>
        )
      )}
    </header>
  );
}

export function Summary({
  meetingId,
  text,
  view,
  missed,
  from,
}: {
  meetingId: number;
  text: string;
  /** The summary as it reads; editing takes its place. */
  view: ReactNode;
  missed: number;
  from: Mode;
}) {
  const t = useStrings().review;
  const [draft, setDraft] = useState<string | null>(null);
  const { busy, run, alert } = useAction();
  const press = () => {
    if (draft === null) return setDraft(text);
    run(
      () => saveSummary(meetingId, draft, from),
      () => setDraft(null),
    );
  };
  return (
    <section className="mb-[30px]">
      <div className="flex min-h-8 items-center justify-between">
        <h2 className="text-lg font-semibold">{t.summary}</h2>
        <button
          type="button"
          data-after-words
          disabled={busy}
          onClick={press}
          className="min-h-8 rounded-[8px] px-[6px] font-medium text-brand"
        >
          {draft === null ? t.edit : t.saveSummary}
        </button>
      </div>
      {draft === null ? (
        view
      ) : (
        <textarea
          aria-label={t.summary}
          dir={dirOf(draft)}
          rows={4}
          value={draft}
          maxLength={10_000}
          onChange={(e) => setDraft(e.target.value)}
          className="mt-1 w-full resize-y rounded-[10px] border border-brand bg-ground px-[14px] py-3 text-[17px] leading-[1.55]"
        />
      )}
      {missed > 0 && <p className={`mt-2 ${WARN}`}>{t.missed(missed)}</p>}
      {alert}
    </section>
  );
}

function Avatar({ name, color, size }: { name: string; color: string; size: 28 | 34 }) {
  const box = size === 34 ? "size-[34px] text-[13px]" : "size-7 text-[11px]";
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-medium ${box} ${name ? "text-[#ffffff]" : "border-[1.5px] border-dashed border-accent text-accent"}`}
      style={name ? { backgroundColor: color } : undefined}
    >
      {name ? initials(name) : "?"}
    </span>
  );
}

/** The colours the timeline gives its lanes, and more for names that have no lane. */
function useColors(voices: string[], others: string[]): (name: string) => string {
  const all = [...new Set([...voices, ...others])];
  const colors = voiceColors(all, useTeam());
  return (name) => colors[all.indexOf(name)] ?? "var(--mut)";
}

function SaidBy({ quote }: { quote: Quote }) {
  const strings = useStrings();
  const name = quote.name || voiceText(quote.label, strings.timeline);
  return (
    <span className="text-sm text-dim">
      {strings.review.said(`\u2068${quote.unchecked ? `${name}, ${strings.timeline.unchecked}` : name}\u2069`)}{" "}
      {quote.at !== null && (
        <span dir="ltr" className="tabular-nums text-brand">
          {stamp(quote.at)}
        </span>
      )}
    </span>
  );
}

function CalendarControl({ point, done, onAdd }: { point: PointData; done: boolean; onAdd: () => void }) {
  const t = useStrings().review;
  const lang = useLang();
  if (!point.calendar) return null;
  if (point.calendar.url) {
    // The day is written in the screen's language, so the event's time is formatted here.
    const { event } = point.calendar;
    const when = event ? `${formatDay(event.day, undefined, localeOf(lang))} ${event.time}` : point.calendar.when;
    return (
      <a href={point.calendar.url} target="_blank" rel="noreferrer" className={LINK}>
        {t.inCalendar(when)}
      </a>
    );
  }
  return done ? null : (
    <button type="button" onClick={onAdd} className={LINK}>
      {t.addCalendar}
    </button>
  );
}

function Adding({ point, from, onClose }: { point: PointData; from: Mode; onClose: () => void }) {
  if (!point.calendar) return null;
  // The calendar dialog is still English.
  return (
    <div dir="ltr" lang="en">
      <AddEvent pointId={point.id} text={point.text} meetingDay={point.calendar.day} from={from} onClose={onClose} />
    </div>
  );
}

const CHIP = "min-h-9 rounded-full border px-3 text-sm font-medium";
function Chips<T extends string | null>({
  items,
  value,
  onPick,
}: {
  items: { value: T; name: string }[];
  value: T;
  onPick: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-[6px]">
      {items.map((c) => (
        <button
          key={c.value ?? ""}
          type="button"
          aria-pressed={c.value === value}
          onClick={() => onPick(c.value)}
          className={`${CHIP} ${c.value === value ? "border-brand bg-sel text-brand" : "border-line"}`}
        >
          <bdi>{c.name}</bdi>
        </button>
      ))}
    </div>
  );
}

function Editor({
  task,
  people,
  days,
  busy,
  onSave,
  onDrop,
}: {
  task: TaskData;
  people: Person[];
  days: DueDays;
  busy: boolean;
  onSave: (text: string, who: string, due: string | null) => void;
  onDrop: () => void;
}) {
  const t = useStrings().review;
  const lang = useLang();
  // A task just added from a line has no words of its own yet.
  const blank = task.text === en.review.newTask || task.text === he.review.newTask;
  const [text, setText] = useState(blank ? "" : task.text);
  const [who, setWho] = useState(task.who);
  const [due, setDue] = useState(task.due);
  // An owner that is none of the people offered keeps a chip of their own.
  const whos = task.who === "keep" ? [{ value: "keep", name: task.owner }, ...people] : people;
  const dues: { value: string | null; name: string }[] = [
    { value: null, name: t.noDue },
    { value: days.tomorrow, name: t.tomorrow },
    { value: days.thursday, name: t.thursday },
    { value: days.sunday, name: t.sunday },
    ...(days.nextSprint ? [{ value: days.nextSprint, name: t.nextSprint }] : []),
  ];
  const seen = new Set<string | null>();
  const offered = dues.filter((d) => !seen.has(d.value) && seen.add(d.value));
  if (task.due && !seen.has(task.due))
    offered.push({ value: task.due, name: formatDay(task.due, undefined, localeOf(lang)) });
  return (
    <div className="mt-3 flex flex-col gap-[13px] ps-[47px]">
      <input
        aria-label={t.task}
        // biome-ignore lint/a11y/noAutofocus: the task was just added, to be typed in
        autoFocus={blank}
        dir={dirOf(text)}
        value={text}
        maxLength={400}
        placeholder={t.taskPh}
        onChange={(e) => setText(e.target.value)}
        className="h-[46px] w-full rounded-[8px] border border-line bg-ground px-[14px] font-medium"
      />
      <Chips items={whos} value={who} onPick={setWho} />
      <Chips items={offered} value={due} onPick={setDue} />
      <div className="flex flex-wrap gap-[10px]">
        <Button
          kind="primary"
          disabled={busy || !who || !text.trim()}
          onClick={() => onSave(text, who === task.who ? "keep" : who, due)}
        >
          {t.saveTask}
        </Button>
        <Button disabled={busy} onClick={onDrop}>
          {t.notTask}
        </Button>
      </div>
      {!who && <p className="text-sm font-medium text-accent">{t.ownerFirst}</p>}
    </div>
  );
}

export function Tasks({
  meetingId,
  tasks,
  people,
  days,
  voices,
  oneOnOne,
  from,
  known,
  unread,
  writing,
  whoAmI,
  add,
  jira,
}: {
  meetingId: number;
  /** In the order they were said. */
  tasks: TaskData[];
  people: Person[];
  days: DueDays;
  /** The timeline's lane names, for the same colours. */
  voices: string[];
  oneOnOne: boolean;
  from: Mode;
  /** The team's correct spellings: when given, the picked task's words can be fixed, see marked.tsx. */
  known?: string[];
  unread: boolean;
  /** A summary or transcript is being written, so the lead is not told to start one. */
  writing: boolean;
  whoAmI?: ReactNode;
  add: ReactNode;
  /** The Jira button, shown under the list of tasks. */
  jira?: ReactNode;
}) {
  const strings = useStrings();
  const t = strings.review;
  const lang = useLang();
  const selected = useSelected();
  const [editing, setEditing] = useState(0);
  const [adding, setAdding] = useState<TaskData | null>(null);
  const focus = useRef(0);
  const { busy, run, alert } = useAction();
  const color = useColors(
    voices,
    tasks.map((k) => k.owner),
  );
  // A task added from the transcript opens to be written.
  useEffect(
    () =>
      onMoment((m) => {
        if (m.edit) setEditing(m.id);
      }),
    [],
  );
  // Focus moves once the buttons work again.
  useEffect(() => {
    if (busy || !focus.current) return;
    const main = document.querySelector<HTMLElement>(`[data-main="${focus.current}"]`);
    if (!main) return;
    main.focus();
    focus.current = 0;
  });

  // The first word of a name, without the comma of "Name, role" ("רונית,, no date said" otherwise).
  const word = (name: string) => name.split(/[\s,]+/)[0] || name;
  const first = (name: string) => {
    const short = word(name);
    return tasks.some((k) => k.owner !== name && word(k.owner) === short) ? name : short;
  };
  // The day names only for the coming week: a meeting from last week must not say "Thursday" for a day already past.
  const inWeek = (due: string) => due >= days.today && due <= addDays(days.today, 7);
  const when = (due: string) => {
    if (due === days.today) return t.dueToday;
    if (due === addDays(days.today, 1)) return t.dueTomorrow;
    if (due === days.thursday && inWeek(due)) return t.thursday;
    if (due === days.sunday && inWeek(due)) return t.sunday;
    if (due === days.nextSprint) return t.dueNextSprint;
    return formatDay(due, undefined, localeOf(lang));
  };
  /** Picks the next unchecked task: a later one first, else the first. */
  const moveOn = (task: TaskData) => {
    setEditing(0);
    const at = tasks.findIndex((k) => k.id === task.id);
    const rest = tasks.filter((k) => !k.checked && k.id !== task.id);
    const next = rest.find((k) => tasks.indexOf(k) > at) ?? rest[0];
    focus.current = next?.id ?? 0;
    if (next) pick(next, false);
    else selectMoment(NOTHING);
  };
  const drop = (task: TaskData) =>
    run(
      () => dismissPoint(task.id, from),
      () => moveOn(task),
    );
  const open = (task: TaskData) => {
    setEditing(task.id);
    pick(task, false);
  };
  const done = tasks.filter((k) => k.checked).length;

  return (
    <section className="mb-8">
      <div className="flex flex-wrap items-center gap-[14px]">
        <h2 className="flex-1 text-lg font-semibold">{tasks.length ? t.taskHead : t.noTasks}</h2>
        <span aria-hidden className="flex flex-wrap gap-1">
          {tasks.map((k) => (
            <span key={k.id} className={`h-[6px] w-[26px] rounded-[3px] ${k.checked ? "bg-ok" : "bg-track"}`} />
          ))}
        </span>
      </div>
      {tasks.length > 0 && (
        <p className="mt-[2px] mb-3 text-dim">
          {done === tasks.length ? t.allChecked : t.checkedOf(done, tasks.length)}
        </p>
      )}
      {unread && (
        <p className={`mb-2 ${WARN}`}>
          {tasks.length ? t.someUnread : t.tasksUnread}
          {!writing && ` ${t.writeAgain}`}
        </p>
      )}
      {whoAmI}
      {tasks.map((k) => {
        const on = selected === k.id;
        const edit = editing === k.id && on && !k.checked;
        const owner = k.ownerUnchecked ? `${k.owner}, ${strings.timeline.unchecked}` : first(k.owner);
        const meta = [k.owner ? `\u2068${owner}\u2069` : t.noOwner, k.due ? t.by(when(k.due)) : t.noDate].join(", ");
        const press = () => (on && k.checked ? selectMoment(NOTHING) : pick(k, true));
        const words = <bdi dir={dirOf(k.text)}>{shown(k.text)}</bdi>;
        return (
          <div
            key={k.id}
            data-row={k.id}
            className={`-mx-[14px] border-t border-line px-[14px] py-3 ${on ? "rounded-[12px] bg-sel" : ""}`}
          >
            <div className="flex flex-wrap items-center gap-[13px]">
              <Avatar name={k.owner} color={color(k.owner)} size={34} />
              <div className="min-w-[45%] flex-1 [overflow-wrap:anywhere]">
                {on && known ? (
                  <p className="text-[17px] leading-[1.35] font-semibold">
                    <Marked text={k.text} known={known} />
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={press}
                    className="block w-full text-start text-[17px] leading-[1.35] font-semibold"
                  >
                    {words}
                  </button>
                )}
                <button type="button" onClick={press} aria-pressed={on} className="block text-start text-sm text-dim">
                  {meta}
                </button>
              </div>
              {k.checked && (
                <span className="flex items-center gap-[6px] text-sm font-medium text-ok">
                  <svg
                    aria-hidden
                    width="15"
                    height="15"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3 8.500l3.500 3.500L13 4.500" />
                  </svg>
                  {k.ticket ? t.inJira : t.checked}
                </span>
              )}
              {!k.checked && !edit && (
                <>
                  <Button disabled={busy} onClick={() => open(k)}>
                    {t.fix}
                  </Button>
                  <Button
                    kind={on ? "primary" : "plain"}
                    data-main={k.id}
                    disabled={busy}
                    onClick={() =>
                      k.owned
                        ? run(
                            () => checkTask(k.id, from),
                            () => moveOn(k),
                          )
                        : open(k)
                    }
                  >
                    {k.owned ? t.correct : t.chooseOwner}
                  </Button>
                </>
              )}
            </div>
            {k.quote && (!k.checked || on) && (
              <button
                type="button"
                onClick={() => pick(k, true)}
                className="mt-[7px] block w-full ps-[47px] text-start"
              >
                {/* The whole quote reads in the words' direction: its speaker and time sit on the same side as the text. */}
                <span dir={dirOf(k.quote.text)} className="block">
                  <SaidBy quote={k.quote} />
                  <span className="block text-base leading-normal [overflow-wrap:anywhere]">{shown(k.quote.text)}</span>
                </span>
              </button>
            )}
            {!k.checked && !edit && k.flag && (
              <div className="mt-2 flex flex-wrap items-center gap-3 ps-[47px] text-sm font-medium text-accent">
                <span>{k.flag === "owner" ? t.noOneTook : t.partOf(k.other)}</span>
                <button type="button" disabled={busy} onClick={() => drop(k)} className={LINK}>
                  {t.notTask}
                </button>
              </div>
            )}
            {edit && (
              <Editor
                task={k}
                people={people}
                days={days}
                busy={busy}
                onSave={(text, who, due) =>
                  run(
                    () => saveTask(k.id, text, who, due, from),
                    () => moveOn(k),
                  )
                }
                onDrop={() => drop(k)}
              />
            )}
            {on && (
              <div className="mt-[10px] flex flex-wrap items-center gap-[10px] ps-[47px] text-sm">
                {k.checked && !oneOnOne && !k.ticket && (
                  <JiraTasks meetingId={meetingId} from={from} pointId={k.id} label={t.alsoJira} />
                )}
                {k.ticket && (
                  <a href={k.ticket.url} target="_blank" rel="noreferrer" className={LINK}>
                    <bdi>{k.ticket.key}</bdi>
                  </a>
                )}
                {k.checked && (
                  <Button data-main={k.id} disabled={busy} onClick={() => run(() => uncheckTask(k.id, from))}>
                    {t.checkAgain}
                  </Button>
                )}
                {k.checked && k.mine && (
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={k.done}
                      disabled={busy}
                      onChange={(e) => run(() => tickPoint(k.id, e.target.checked, from))}
                      className="size-5 accent-brand"
                    />
                    {t.done}
                  </label>
                )}
                {k.checked && <CalendarControl point={k} done={k.done} onAdd={() => setAdding(k)} />}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(() => claimPoint(k.id, !k.mine, from))}
                  className={LINK}
                >
                  {k.mine ? t.notMine : t.mine}
                </button>
              </div>
            )}
          </div>
        );
      })}
      {jira && <div className="mt-4">{jira}</div>}
      {alert}
      {add}
      {adding && <Adding key={adding.id} point={adding} from={from} onClose={() => setAdding(null)} />}
    </section>
  );
}

export function Sections({
  meetingId,
  sections,
  voices,
  oneOnOne,
  from,
  known,
  writing,
  removed,
}: {
  meetingId: number;
  sections: SectionData[];
  voices: string[];
  oneOnOne: boolean;
  from: Mode;
  known?: string[];
  writing: boolean;
  /** How many points of the meeting are removed. */
  removed: number;
}) {
  const strings = useStrings();
  const t = strings.review;
  const selected = useSelected();
  const [adding, setAdding] = useState<PointData | null>(null);
  const { busy, run, alert } = useAction();
  const color = useColors(
    voices,
    sections.flatMap((s) => s.rows.map((r) => r.quote?.name ?? "")),
  );
  const name = {
    decision: oneOnOne ? t.agreed : t.decisions,
    question: oneOnOne ? t.followUps : t.questions,
    change: t.changes,
  };
  return (
    <>
      {sections.map((s) => (
        <section key={s.kind} className="mb-[26px]">
          <h2 className="mb-2 flex items-center gap-[9px] text-base font-semibold">
            {s.kind !== "change" && (
              <svg
                aria-hidden
                width="17"
                height="17"
                viewBox="0 0 16 16"
                fill={ICON[s.kind][1]}
                stroke={ICON[s.kind][2]}
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={ICON[s.kind][0]} />
              </svg>
            )}
            {name[s.kind]}
          </h2>
          {s.unwritten && (
            <p className={`mb-2 ${WARN}`}>
              {t.unwritten}
              {!writing && `. ${t.writeAgain}`}
            </p>
          )}
          {s.rows.map((r) => {
            const on = selected === r.id;
            const status =
              s.kind === "decision" && r.saved ? t.inKnowledge : s.kind === "question" && r.checked ? t.nowTask : "";
            const press = () => (on ? selectMoment(NOTHING) : pick(r, true));
            const said = r.quote;
            return (
              <div
                key={r.id}
                data-row={r.id}
                className={`-mx-[14px] border-t border-line px-[14px] ${on ? "rounded-[12px] bg-sel" : ""}`}
              >
                <div className="flex items-center gap-4">
                  {s.kind === "change" && (
                    <input
                      type="checkbox"
                      aria-label={`${t.done}: ${r.text}`}
                      checked={r.done}
                      disabled={busy}
                      onChange={(e) => run(() => tickPoint(r.id, e.target.checked, from))}
                      className="size-5 shrink-0 accent-brand"
                    />
                  )}
                  {on && known ? (
                    // An open row shows its words to fix, outside the button, and its time closes the row.
                    <>
                      <p
                        className={`min-w-0 flex-1 py-[9px] leading-[1.4] font-medium [overflow-wrap:anywhere] ${r.done ? "text-dim line-through" : ""}`}
                      >
                        <Marked text={r.text} known={known} />
                      </p>
                      {status && <span className="text-sm whitespace-nowrap text-ok">{status}</span>}
                      {said && said.at !== null && (
                        <button type="button" onClick={press} className="min-h-11 text-sm tabular-nums text-brand">
                          <span dir="ltr">{stamp(said.at)}</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={press}
                      aria-expanded={on}
                      className="flex min-h-[50px] min-w-0 flex-1 items-center gap-4 py-[9px] text-start"
                    >
                      <span
                        className={`min-w-0 flex-1 leading-[1.4] font-medium [overflow-wrap:anywhere] ${r.done ? "text-dim line-through" : ""}`}
                      >
                        <bdi dir={dirOf(r.text)}>{shown(r.text)}</bdi>
                      </span>
                      {status && <span className="text-sm whitespace-nowrap text-ok">{status}</span>}
                      {said && said.at !== null && (
                        <span dir="ltr" className="text-sm tabular-nums text-brand">
                          {stamp(said.at)}
                        </span>
                      )}
                    </button>
                  )}
                </div>
                {on && (
                  <div className="flex flex-col gap-[14px] pt-[2px] pb-4">
                    {said && (
                      <div dir={dirOf(said.text)} className="flex items-start gap-3">
                        <Avatar name={said.name} color={color(said.name)} size={28} />
                        <p dir={dirOf(said.text)} className="min-w-0 flex-1 text-base [overflow-wrap:anywhere]">
                          {shown(said.text)}
                        </p>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-[10px]">
                      {s.kind === "decision" && from === "live" && (!oneOnOne || r.saved) && (
                        <Button
                          kind={r.saved ? "plain" : "primary"}
                          disabled={busy}
                          onClick={() => run(() => saveDecision(r.id, !r.saved, from))}
                        >
                          {r.saved ? t.undo : t.saveKnowledge}
                        </Button>
                      )}
                      {s.kind === "question" && (
                        <Button
                          kind={r.checked ? "plain" : "primary"}
                          disabled={busy}
                          onClick={() => run(() => turnIntoTask(r.id, !r.checked, from))}
                        >
                          {r.checked ? t.undo : t.turnTask}
                        </Button>
                      )}
                      <Button disabled={busy} onClick={() => run(() => dismissPoint(r.id, from))}>
                        {s.kind === "question" ? t.answered : t.remove}
                      </Button>
                      {r.ticket && (
                        <a href={r.ticket.url} target="_blank" rel="noreferrer" className={LINK}>
                          <bdi>{r.ticket.key}</bdi>
                        </a>
                      )}
                      <CalendarControl point={r} done={r.done} onAdd={() => setAdding(r)} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {s.add}
        </section>
      ))}
      {removed > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => restorePoints(meetingId, from))}
          className={QUIET}
        >
          {t.bringBack(removed)}
        </button>
      )}
      {alert}
      {adding && <Adding key={adding.id} point={adding} from={from} onClose={() => setAdding(null)} />}
    </>
  );
}
