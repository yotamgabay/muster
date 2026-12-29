"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useRecorder } from "@/app/meetings/recorder";
import { CopyButton } from "@/app/standup/copy";
import { AskAnswer, notesOf } from "@/components/ask-answer";
import { ChatAnswer } from "@/components/ask-chat";
import { toggleClass } from "@/components/ask-tiles";
import { Explain } from "@/components/explain";
import { useShlomi } from "@/components/monkey";
import { DemoNotice, useDemo } from "@/components/shell-context";
import { useStrings } from "@/components/strings";
import { TalkButton } from "@/components/talk-button";
import { buttonClass, Info, inputClass } from "@/components/ui";
import type { View } from "@/lib/ask";
import type { ChatResult } from "@/lib/ask-chat";
import {
  ASK_EVENT,
  type Chips,
  DEFAULT_CHIPS,
  filtersFor,
  fix,
  type Period,
  type PeriodRange,
  type Response,
  TOUR_EVENT,
  viewChoices,
} from "@/lib/ask-panel";
import { addRecent, RECENT_KEY, type Recent, readRecent, takeHandOver } from "@/lib/ask-recent";
import { rowCount } from "@/lib/ask-rows";
import { asText, followUps, summary } from "@/lib/ask-summary";
import { formatDay } from "@/lib/dates";
import { memberName } from "@/lib/member-name";
import { type Item, paletteItems } from "@/lib/palette";
import { SAMPLE_EVENT, SAMPLE_HREF } from "@/lib/sample-link";
import type { Ticket } from "@/lib/tickets";
import { notUnderstood, understand } from "@/lib/understand";
import { en } from "@/strings/en";

type Words = typeof en.ask;
type Preset = Exclude<Period, PeriodRange>;

/** A period's chip text: the preset's name, or its days ("1 Sep – now", "1–31 Oct"). */
export function periodLabel(period: Period, t: Words = en.ask, locale = "en-GB"): string {
  if (typeof period === "string") return t.period[period];
  const day = (d: string, opts?: Intl.DateTimeFormatOptions) => formatDay(d, opts, locale);
  if (period.to === null) return t.untilNow(day(period.from));
  if (period.from === period.to) return day(period.from);
  const sameMonth = period.from.slice(0, 7) === period.to.slice(0, 7);
  if (sameMonth) return `${day(period.from, { day: "numeric" })}–${day(period.to)}`;
  return `${day(period.from)} – ${day(period.to)}`;
}
/** The subjects a sort can apply to. A sort with any other subject sets the subject to work (see merge). */
const SORTABLE_WHATS: Chips["what"][] = ["work", "tickets", "pulls"];
const WHATS: Chips["what"][] = ["work", "tickets", "pulls", "reviews", "presence", "meetings", "tasks"];
const PERIODS = Object.keys(en.ask.period) as Preset[];

const MENU_ITEM =
  "block w-full rounded-[10px] px-3 py-2 text-start text-sm hover:bg-sel/50 aria-pressed:bg-sel aria-pressed:font-semibold disabled:text-dim";
const SMALL_BUTTON = "grid size-8 shrink-0 place-items-center rounded-md border border-line bg-panel hover:border-ink";

/** The row a press named. It belongs to one question (`scope`), so a new question leaves it behind. */
interface Picked {
  scope: string;
  /** The row a press named. A press makes a new object, so a press opens that row again after the lead closed it. */
  named: { id: string } | null;
}
const NO_PICK: Picked = { scope: "", named: null };

type Load =
  | { status: "loading" }
  | { status: "ok"; response: Response }
  | { status: "error"; message: string }
  | { status: "failed" };

/**
 * What the screen says after a sentence that has no answer on screen. "noModel" says why no model read it; "unheard"
 * then names the part the plain rules did not understand, with one question that works (it runs when pressed).
 */
type Said =
  | { kind: "noModel"; sample: boolean; unheard: { part: string; suggestion: string } | null }
  | { kind: "failed"; message: string; question: string }
  | { kind: "record" }
  | { kind: "choose"; items: Item[] }
  | { kind: "thinking" }
  | { kind: "note" }
  | null;

const TICKET_KEY = /^[a-z][a-z0-9]*-\d+$/i;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The chips after a change. */
function merge(chips: Chips, next: Partial<Chips>): Chips {
  const merged: Chips = { ...chips, ...next };
  // A sort is about work. A subject that cannot be sorted, chosen now, drops the sort, so the choice sticks; a sort
  // alone ("the longest one") with such a subject asks for work.
  if (merged.sort && !SORTABLE_WHATS.includes(merged.what)) {
    if (next.what !== undefined) {
      merged.sort = null;
      merged.limit = null;
    } else merged.what = "work";
  }
  return fix(merged);
}

/** The icon of a view: list, two columns, a day line, bars. */
function ViewIcon({ view, title }: { view: View; title: string }) {
  const props = {
    "aria-hidden": "true" as const,
    viewBox: "0 0 24 24",
    className: "size-4",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (view === "list") {
    return (
      <svg {...props}>
        <title>{title}</title>
        <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
      </svg>
    );
  }
  if (view === "sideBySide") {
    return (
      <svg {...props}>
        <title>{title}</title>
        <rect x="3" y="4" width="8" height="16" rx="1" />
        <rect x="13" y="4" width="8" height="16" rx="1" />
      </svg>
    );
  }
  if (view === "timeline") {
    return (
      <svg {...props}>
        <title>{title}</title>
        <path d="M6 3v18M10 7h10M10 17h10" />
        <path d="M6 7h.01M6 17h.01" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <title>{title}</title>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  );
}

/** A chip: its value as a small pill that opens its choices in a menu. A press outside, or Escape, closes the menu. */
function ChipMenu({ value, children }: { value: string; children: (close: () => void) => ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  // Closing hides the menu's button that had focus, so focus goes back to the chip itself.
  const close = useCallback(() => {
    if (!ref.current) return;
    ref.current.open = false;
    ref.current.querySelector("summary")?.focus();
  }, []);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const d = ref.current;
      if (!d?.open || d.contains(e.target as Node)) return;
      d.open = false;
      e.stopPropagation();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);
  // On the window, not on the menu: an open menu can lose focus.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !ref.current?.open) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);
  return (
    <details ref={ref} className="relative">
      <summary className="inline-flex h-9 cursor-pointer list-none items-center rounded-full border border-line bg-panel px-3 text-sm hover:border-ink [&::-webkit-details-marker]:hidden">
        {value}
      </summary>
      <div className="absolute start-0 top-full z-20 mt-1 grid max-h-64 min-w-52 gap-1 overflow-y-auto rounded-[10px] border border-line bg-panel p-1">
        {children(close)}
      </div>
    </details>
  );
}

/** Shlomi, flat, in the theme's colours (docs/v2/design-source.txt). */
function Face() {
  return (
    <svg width="52" height="52" viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
      <circle cx="7" cy="23" r="6" fill="var(--acc)" />
      <circle cx="41" cy="23" r="6" fill="var(--acc)" />
      <circle cx="24" cy="23" r="18" fill="var(--acc)" />
      <path d="M24 17c-3-5-12-3-12 4 0 3 1 4 1 7 0 6 5 9 11 9s11-3 11-9c0-3 1-4 1-7 0-7-9-9-12-4z" fill="var(--sel)" />
      <circle cx="18.5" cy="22" r="1.9" fill="var(--ink)" />
      <circle cx="29.5" cy="22" r="1.9" fill="var(--ink)" />
      <path d="M20 30q4 2.5 8 0" stroke="var(--ink)" strokeWidth="1.7" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** The two columns of the screen: the recent questions, and Shlomi with what is in `children`. Presentational. */
export function AskFrame({
  recents,
  selected,
  onPick,
  children,
}: {
  recents: { id: string; q: string }[];
  selected: string | null;
  onPick: (id: string) => void;
  children?: ReactNode;
}) {
  const strings = useStrings();
  return (
    <>
      <section className="flex w-[372px] shrink-0 flex-col border-e border-line max-[900px]:w-full max-[900px]:border-0">
        <header className="flex min-h-[72px] items-center px-5 pt-5 pb-3.5">
          <h2 className="text-xl font-semibold tracking-[-0.01em]">{strings.askShlomi}</h2>
        </header>
        <div className="px-5 empty:hidden">
          <DemoNotice />
        </div>
        <ul className="flex flex-col gap-0.5 px-2.5 pb-5">
          {recents.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                aria-current={r.id === selected ? "true" : undefined}
                onClick={() => onPick(r.id)}
                className={`w-full rounded-[10px] px-2.5 py-[13px] text-start font-medium leading-[1.35] [overflow-wrap:anywhere] ${r.id === selected ? "bg-sel" : "hover:bg-sel/55"}`}
              >
                <span dir="auto" className="block">
                  {r.q}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <div className={`min-w-0 flex-1${selected ? " max-[900px]:order-first" : ""}`}>
        <div className="flex max-w-[800px] flex-col gap-[30px] px-14 pt-8 pb-12 max-[900px]:px-4 max-[900px]:py-6">
          <div className="flex items-center gap-4">
            <Face />
            <div>
              <h1 className="text-[30px] font-semibold leading-tight">{strings.ask.name}</h1>
              <p className="text-dim">{strings.ask.subtitle}</p>
            </div>
          </div>
          {children}
        </div>
      </div>
    </>
  );
}

/**
 * Ask Shlomi: the recent questions, one answer, and a box to ask. A question the plain rules read is answered by
 * /api/ask from its chips (read only); any other goes to the lead's model. Nothing here changes data; a new recording
 * is only set up, and nothing records until Record is pressed in the form. The recent questions stay in the browser.
 */
export function AskScreen({
  members,
  meetings,
  tickets,
  reach,
}: {
  members: { id: number; name: string; role: string; active: boolean }[];
  meetings: { id: number; title: string; day: string }[];
  tickets: Ticket[];
  /** How far back Troop keeps history (historyDays), and how far the last sync reached (synced). */
  reach: { historyDays: number; synced: number };
}) {
  const router = useRouter();
  const strings = useStrings();
  const t = strings.ask;
  const locale = strings.today.fresh.locale;
  const { id: recordingId, status } = useRecorder("status");
  const demo = useDemo();
  const { tour, recording: shlomiRecording } = useShlomi();
  const [recents, setRecents] = useState<Recent[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  // Set once the browser's recent questions are read, so the first request is for the right one.
  const [ready, setReady] = useState(false);
  const [text, setText] = useState("");
  const [chips, setChips] = useState<Chips>(DEFAULT_CHIPS);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [said, setSaid] = useState<Said>(null);
  const [pick, setPick] = useState<Picked>(NO_PICK);
  // Counts each question, pick and chip change. A LiteLLM reply applies only if the count has not moved.
  const round = useRef(0);
  // The latest runText (set after it is defined). The event is registered once, so it calls through this ref.
  const runAsked = useRef<(raw: string, past: Recent[], base: Chips) => void>(() => undefined);
  const asking = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const loadedFor = useRef("");
  const items = paletteItems(members, meetings, recordingId, tickets, demo, status);
  const activeMembers = members.filter((m) => m.active).map((m) => ({ id: m.id, name: m.name }));
  // The names shown: a namesake gets its role or number, as on the meeting page.
  const shownMembers = members.filter((m) => m.active).map((m) => ({ id: m.id, name: memberName(m, members) }));
  const storeKey = demo ? RECENT_KEY.demo : RECENT_KEY.live;
  const entry = recents.find((r) => r.id === selected) ?? null;
  const chat = entry?.kind === "chat" ? entry : null;
  const isChat = chat !== null;
  const chipsKey = JSON.stringify(chips);
  // A new person, subject, period or filter is a new question: the open row is cleared. The view is not.
  const scope = JSON.stringify([chips.who, chips.what, chips.period, chips.filter]);
  const named = pick.scope === scope ? pick.named : null;
  const openId = named?.id ?? null;
  const choose = (id: string | null) => setPick({ scope, named: id === null ? null : { id } });

  /** A question still on its way no longer counts, and the server is told to stop. */
  const drop = () => {
    round.current++;
    asking.current?.abort();
    asking.current = null;
  };
  const change = (next: Partial<Chips>) => {
    drop();
    setSaid(null);
    setChips((c) => merge(c, next));
  };
  /** Shows a kept question; null shows the team overview. */
  const show = (next: Recent | null) => {
    drop();
    setSaid(null);
    setPick(NO_PICK);
    setSelected(next?.id ?? null);
    setChips(next?.kind === "chips" ? next.chips : DEFAULT_CHIPS);
    // Kept chips are asked again, so the figures are today's.
    setAttempt((n) => n + 1);
  };

  /** What happens with a question when no model can read it: its chips when the rules have them, else what they missed. */
  const noModel = (sentence: string, sample: boolean, thread: string, base: Chips, shown: string) => {
    const u = understand(sentence, { members: activeMembers, items });
    setSelected(null);
    if (u.kind === "ask") {
      const next = merge(base, u.chips);
      const kept: Recent = { id: newId(), thread, q: shown, kind: "chips", chips: next };
      setRecents(addRecent(storeKey, kept));
      setSelected(kept.id);
      setChips(next);
      setSaid({ kind: "noModel", sample, unheard: null });
      return;
    }
    const missed = notUnderstood(sentence, activeMembers, items);
    // The whole key is the part: "ORB-999" is not a thing the rules could read.
    const part = TICKET_KEY.test(sentence) ? sentence : missed.part;
    setSaid({ kind: "noModel", sample, unheard: { part, suggestion: missed.suggestion } });
  };

  /** Asks the lead's model. Only a reply from the same round is shown. */
  const ask = (question: string, mine: number, past: Recent[], base: Chips, shown: string) => {
    const controller = new AbortController();
    asking.current = controller;
    const note = () => {
      if (mine === round.current) setSaid({ kind: "note" });
    };
    // `past` is newest first and starts at the question on screen.
    const thread = past[0]?.thread ?? newId();
    const history = past
      .flatMap((r) => (r.kind === "chat" && r.thread === thread ? [{ q: r.q, a: r.a.slice(0, 2000) }] : []))
      .slice(0, 6)
      .reverse();
    fetch("/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question, history }),
      signal: controller.signal,
    })
      .then(async (r) => {
        const result = r.ok ? ((await r.json()) as ChatResult) : null;
        if (mine !== round.current) return;
        if (result?.kind === "answer") {
          const { text: a, sources, views } = result;
          const kept: Recent = { id: newId(), thread, q: shown, kind: "chat", a, sources, views };
          setRecents(addRecent(storeKey, kept));
          setSelected(kept.id);
          setSaid(null);
          // The box empties for a follow-up, unless something new was typed meanwhile.
          setText((typed) => (typed.trim() === question ? "" : typed));
        } else if (result?.kind === "noModel") noModel(question, result.sample, thread, base, shown);
        else if (result?.kind === "failed") setSaid({ kind: "failed", message: result.message, question });
        else note();
      })
      .catch(note);
  };

  const go = (it: Item) => {
    drop();
    setSaid(null);
    if (it.href === SAMPLE_HREF) {
      window.dispatchEvent(new Event(SAMPLE_EVENT));
      return;
    }
    if (it.external) {
      window.open(it.href, "_blank", "noopener,noreferrer");
      return;
    }
    router.push(it.href);
  };

  /** The kept questions from the one on screen back: what a follow-up follows. */
  const before = entry ? recents.slice(recents.indexOf(entry)) : [];

  /**
   * Runs one sentence: a page, a ticket, a choice or a recording at once; anything else is a question for the model.
   * `past` is what the question follows, and `base` the chips its own are laid over. `shown` is the question as the
   * screen words it (in the screen's language); `raw` is what is understood, always in English.
   */
  const runText = (raw: string, past: Recent[] = before, base: Chips = chips, shown = raw.trim()) => {
    drop();
    const mine = round.current;
    const u = understand(raw, { members: activeMembers, items });
    setSaid(null);
    const sentence = raw.trim().slice(0, 500);
    if (u.kind === "go") go(u.item);
    else if (u.kind === "choose") setSaid({ kind: "choose", items: u.items });
    else if (u.kind === "record") setSaid({ kind: "record" });
    else if (sentence === "") return;
    else {
      setSaid({ kind: "thinking" });
      ask(sentence, mine, past, base, shown.slice(0, 500));
    }
  };
  useEffect(() => {
    runAsked.current = runText;
  });

  /** A question from the palette is asked at once, with no earlier chat. */
  const asked = (typed: string) => {
    show(null);
    setText(typed);
    runAsked.current(typed, [], DEFAULT_CHIPS);
  };

  // Reads the recent questions, and shows the newest one, or asks what the palette handed over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once for each store
  useEffect(() => {
    if (loadedFor.current === storeKey) return;
    loadedFor.current = storeKey;
    const kept = readRecent(storeKey);
    setRecents(kept);
    setReady(true);
    const typed = takeHandOver();
    if (typed !== null && typed.trim() !== "") asked(typed);
    else show(kept[0] ?? null);
    field.current?.focus({ preventScroll: true });
  }, [storeKey]);

  // The palette, used while this screen is open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: registered once; it calls through the ref
  useEffect(() => {
    const onAsk = () => {
      const typed = takeHandOver();
      if (typed === null) return;
      if (typed.trim() !== "") asked(typed);
      // After the palette has closed, so its focus handling is not fought over.
      else window.setTimeout(() => field.current?.focus(), 0);
    };
    window.addEventListener(ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASK_EVENT, onAsk);
  }, []);

  // Asks the answer engine for the chips on screen. Only the latest reply is kept.
  useEffect(() => {
    if (!ready || isChat) return;
    let live = true;
    setLoad({ status: "loading" });
    // `try` changes on Retry, so a retry is a new request. The server ignores it.
    fetch(`/api/ask?q=${encodeURIComponent(chipsKey)}&try=${attempt}`, { cache: "no-store" })
      .then(async (r) => {
        const body = (await r.json()) as Response | { error: string };
        if (!live) return;
        if (r.ok && "parts" in body) setLoad({ status: "ok", response: body });
        else if (r.status === 400 && "error" in body) setLoad({ status: "error", message: body.error });
        else setLoad({ status: "failed" });
      })
      .catch(() => {
        if (live) setLoad({ status: "failed" });
      });
    return () => {
      live = false;
    };
  }, [ready, isChat, chipsKey, attempt]);

  // A row a follow-up opened is opened again if the lead closed it, and brought into view at once (no smooth scroll).
  useEffect(() => {
    if (named === null || load.status !== "ok") return;
    const row = document.querySelector<HTMLDetailsElement>(`[data-row="${CSS.escape(named.id)}"]`);
    if (!row) return;
    row.open = true;
    row.scrollIntoView({ block: "nearest" });
  }, [named, load]);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    runText(text);
  };

  const recording = items.find((i) => i.id === "recording");
  // The people chosen, in order. "team" is every active member.
  const list: number[] = chips.who === "team" ? [] : chips.who;
  const nameOfId = (id: number): string => {
    const m = members.find((x) => x.id === id);
    return m ? memberName(m, members) : "";
  };
  const chosenNames = list.map(nameOfId).filter(Boolean);
  const personLabel = chosenNames.length === 0 ? t.team : t.and(chosenNames);
  const whatValue = [t.whatShort[chips.what], chips.filter === "all" ? "" : t.filter[chips.filter]]
    .filter(Boolean)
    .join(" · ");

  // The view that is shown: the chosen one when it makes sense for these chips, else the list.
  const choices = viewChoices(chips);
  const view: View = choices.includes(chips.view) ? chips.view : "list";
  const loaded = load.status === "ok" ? load.response : null;
  const sentence = loaded ? summary(loaded, chips.who, shownMembers, t, locale) : null;
  const rows = loaded ? rowCount(loaded) : 0;
  const hasRows = rows > 0;
  const copyText = loaded && sentence && hasRows ? asText(sentence, loaded, shownMembers, t, locale) : "";
  const follow = loaded ? followUps(chips, loaded, shownMembers, t).slice(0, 2) : [];
  const notes = loaded ? notesOf(loaded, shownMembers, t) : [];
  // Under "Since": widen the history in Settings. Not when 180 days are kept and synced; "Sync" when the widening is not synced.
  const unsynced = reach.synced < reach.historyDays;
  const showReach = !(reach.historyDays === 180 && reach.synced >= 180);
  // While the answer loads there are no rows yet; the switch still shows, so the pressed button does not vanish.
  const showViews = choices.length > 1 && !(loaded !== null && view === "list" && rows < 2);

  return (
    <AskFrame recents={recents} selected={selected} onPick={(id) => show(recents.find((r) => r.id === id) ?? null)}>
      <div className="flex flex-col gap-6">
        {entry && (
          <button
            type="button"
            className="self-start text-sm text-dim underline underline-offset-2"
            onClick={() => show(null)}
          >
            {t.back}
          </button>
        )}

        {chat ? (
          <>
            <ChatAnswer key={chat.id} turn={chat} />
            <p className="text-xs text-dim">{t.sent}</p>
          </>
        ) : (
          <>
            {entry && (
              <p dir="auto" className="text-xl font-semibold [overflow-wrap:anywhere]">
                {entry.q}
              </p>
            )}

            {(load.status === "loading" || sentence !== null) && (
              <div className="flex items-start gap-2">
                <p
                  className={`max-w-[62ch] text-lg leading-[1.6] [overflow-wrap:anywhere] ${load.status === "loading" ? "text-dim" : ""}`}
                  role="status"
                >
                  {load.status === "loading" ? t.looking : sentence}
                </p>
                {notes.length > 0 && (
                  <Info label={t.about}>
                    <ul className="grid gap-2">
                      {notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </Info>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <ChipMenu value={personLabel}>
                {(close) => (
                  <>
                    <button
                      type="button"
                      aria-pressed={list.length === 0}
                      className={MENU_ITEM}
                      onClick={() => {
                        change({ who: "team" });
                        close();
                      }}
                    >
                      {t.team}
                    </button>
                    {shownMembers.map((m) => {
                      const chosen = list.includes(m.id);
                      return (
                        <div key={m.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-pressed={chosen}
                            className={`${MENU_ITEM} min-w-0 flex-1`}
                            onClick={() => {
                              change({ who: [m.id] });
                              close();
                            }}
                          >
                            {m.name}
                          </button>
                          {list.length > 0 &&
                            (chosen ? (
                              <button
                                type="button"
                                aria-label={t.removePerson(m.name)}
                                title={t.removePerson(m.name)}
                                className={SMALL_BUTTON}
                                onClick={() => {
                                  const next = list.filter((id) => id !== m.id);
                                  change({ who: next.length === 0 ? "team" : next });
                                }}
                              >
                                −
                              </button>
                            ) : (
                              <button
                                type="button"
                                aria-label={t.addPerson(m.name)}
                                title={t.addPerson(m.name)}
                                className={SMALL_BUTTON}
                                onClick={() => change({ who: [...list, m.id] })}
                              >
                                +
                              </button>
                            ))}
                        </div>
                      );
                    })}
                  </>
                )}
              </ChipMenu>

              <ChipMenu value={periodLabel(chips.period, t, locale)}>
                {(close) =>
                  PERIODS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={chips.period === p}
                      className={MENU_ITEM}
                      onClick={() => {
                        change({ period: p });
                        close();
                      }}
                    >
                      {t.period[p]}
                    </button>
                  ))
                }
              </ChipMenu>

              {chips.sort && (
                <span className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line bg-panel ps-3 pe-1 text-sm">
                  {`${t.sort[chips.sort]}${chips.limit ? ` · ${chips.limit}` : ""}`}
                  <button
                    type="button"
                    aria-label={t.removeSort}
                    title={t.removeSort}
                    onClick={() => change({ sort: null, limit: null })}
                    className="grid size-7 place-items-center rounded-lg text-dim hover:bg-sunk hover:text-ink"
                  >
                    ×
                  </button>
                </span>
              )}

              <ChipMenu value={whatValue}>
                {(close) => (
                  <>
                    {WHATS.map((w) => (
                      <button
                        key={w}
                        type="button"
                        aria-pressed={chips.what === w}
                        className={MENU_ITEM}
                        onClick={() => {
                          change({ what: w });
                          close();
                        }}
                      >
                        {t.what[w]}
                      </button>
                    ))}
                    <hr className="my-1 border-line" />
                    {filtersFor(chips.what).map((f) => (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={chips.filter === f}
                        className={MENU_ITEM}
                        onClick={() => {
                          change({ filter: f });
                          close();
                        }}
                      >
                        {t.filter[f]}
                      </button>
                    ))}
                  </>
                )}
              </ChipMenu>

              {showViews && (
                <fieldset aria-label={t.viewGroup} className="ms-auto flex gap-1">
                  {choices.map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-label={t.view[v]}
                      title={t.view[v]}
                      aria-pressed={view === v}
                      onClick={() => change({ view: v })}
                      className="grid size-9 place-items-center rounded-md border border-line bg-panel text-dim hover:text-ink aria-pressed:border-ink aria-pressed:bg-sunk aria-pressed:text-ink"
                    >
                      <ViewIcon view={v} title={t.view[v]} />
                    </button>
                  ))}
                </fieldset>
              )}
            </div>

            <div>
              {hasRows && <h2 className="mb-2 text-[15px] font-semibold">{t.from}</h2>}
              {loaded?.since && (
                <p className="mb-3 flex flex-wrap items-center gap-3 text-sm text-dim">
                  {t.since(formatDay(loaded.since, undefined, locale))}
                  {showReach && (
                    <button
                      type="button"
                      className="text-ink underline underline-offset-2"
                      // Syncing is on the Connections tab; the history window is on the Workflow tab.
                      onClick={() =>
                        router.push(unsynced ? "/settings?tab=connections" : "/settings?tab=workflow#historyDays")
                      }
                    >
                      {unsynced ? t.syncSettings : t.lookBack}
                    </button>
                  )}
                </p>
              )}
              {loaded && (
                <AskAnswer
                  response={loaded}
                  members={shownMembers}
                  view={view}
                  openId={openId ?? undefined}
                  t={t}
                  locale={locale}
                />
              )}
              {load.status === "error" && <p className="text-dim">{load.message}</p>}
              {load.status === "failed" && (
                <p className="flex flex-wrap items-center gap-3 text-dim">
                  {t.noAnswer}
                  <button type="button" onClick={() => setAttempt((n) => n + 1)} className="underline">
                    {t.retry}
                  </button>
                </p>
              )}
            </div>

            {(follow.length > 0 || hasRows) && (
              <div className="flex flex-wrap items-center gap-2">
                {follow.map((f) =>
                  f.kind === "stuck" ? (
                    <button
                      key={f.label}
                      type="button"
                      className={toggleClass}
                      onClick={() => {
                        choose(f.id);
                        if (view === "chart") change({ view: "list" });
                      }}
                    >
                      {f.label}
                    </button>
                  ) : (
                    <button key={f.label} type="button" className={toggleClass} onClick={() => change(f.chips)}>
                      {f.label}
                    </button>
                  ),
                )}
                {hasRows && (
                  <CopyButton key={copyText} text={copyText} label={t.copy} done={t.copied} failed={t.noCopy} />
                )}
              </div>
            )}
          </>
        )}
      </div>

      {said?.kind === "thinking" && (
        <p className="text-sm text-dim" role="status">
          {t.thinking}
        </p>
      )}
      {said?.kind === "note" && (
        <div className="text-sm" role="status">
          {t.noAnswer}
        </div>
      )}
      {said?.kind === "failed" && (
        <div className="grid justify-items-start gap-2 text-sm" role="status">
          <div>
            <Explain text={said.message} />
          </div>
          <button type="button" className={toggleClass} onClick={() => runText(said.question)}>
            {t.retry}
          </button>
        </div>
      )}
      {said?.kind === "noModel" && (
        <div className="grid gap-2 text-sm">
          <p className="flex flex-wrap items-center gap-3">
            {said.sample ? t.sample : t.noModel}
            <button
              type="button"
              className="text-dim underline underline-offset-2"
              onClick={() => router.push("/settings#llm")}
            >
              {t.connect}
            </button>
          </p>
          {said.unheard && (
            <>
              {said.unheard.part !== "" && <p>{t.notUnderstood(said.unheard.part)}</p>}
              <button
                type="button"
                className={`${toggleClass} justify-self-start`}
                onClick={() => {
                  const next = said.unheard?.suggestion ?? "";
                  setText(t.suggestion(next));
                  runText(next, before, chips, t.suggestion(next));
                }}
              >
                {t.suggestion(said.unheard.suggestion)}
              </button>
            </>
          )}
        </div>
      )}
      {said?.kind === "choose" && (
        <ul className="grid gap-1">
          {said.items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                onClick={() => go(it)}
                className="w-full rounded-[10px] px-3 py-2 text-start hover:bg-sel/50"
              >
                <bdi>{it.label}</bdi> {it.hint && <bdi className="text-xs text-dim">{it.hint}</bdi>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {said?.kind === "record" && (
        <div className="rounded-md border border-line p-3">
          {recordingId !== 0 ? (
            <>
              <p className="text-sm">{t.running}</p>
              {recording && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {/* The same target as the palette: the sample team goes to Settings, not to a recording. */}
                  <button type="button" onClick={() => go(recording)} className={buttonClass.primary}>
                    {t.goToRecording}
                  </button>
                  <span className="text-xs text-dim">{recording.hint}</span>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="text-sm">{t.startRecording}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => router.push(`/meetings?new=${Date.now()}`)}
                  className={buttonClass.primary}
                >
                  {t.setUp}
                </button>
                <button type="button" onClick={() => setSaid(null)} className={buttonClass.plain}>
                  {t.cancel}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <form onSubmit={submit} className="flex items-start gap-2.5">
          <TalkButton
            className="min-w-0 flex-1"
            recording={recordingId !== 0 || shlomiRecording}
            onText={(heard) => {
              // What was heard fills the box; Enter still runs it as typed text, so a word can be fixed first.
              drop();
              setSaid(null);
              setText(heard.slice(0, 500));
              field.current?.focus();
            }}
          >
            <input
              ref={field}
              type="text"
              aria-label={t.box}
              dir="auto"
              autoComplete="off"
              placeholder={t.placeholder}
              value={text}
              maxLength={500}
              onChange={(e) => setText(e.target.value)}
              className={`${inputClass} h-12 rounded-[10px]! px-4! pe-12!`}
            />
          </TalkButton>
          <button type="submit" className={`${buttonClass.primary} h-12`}>
            {t.submit}
          </button>
        </form>
        {tour.length > 0 && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(TOUR_EVENT))}
            className="self-start text-xs text-dim underline underline-offset-2"
          >
            {t.tour}
          </button>
        )}
      </div>
    </AskFrame>
  );
}
