"use client";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useRecorder } from "@/app/meetings/recorder";
import { CopyButton } from "@/app/standup/copy";
import { AskAnswer, notesOf } from "@/components/ask-answer";
import { AskChat, type Turn } from "@/components/ask-chat";
import { toggleClass } from "@/components/ask-tiles";
import { Dialog } from "@/components/dialog";
import { Explain } from "@/components/explain";
import { useShlomi } from "@/components/monkey";
import { useDemo } from "@/components/shell-context";
import { TalkButton } from "@/components/talk-button";
import { buttonClass, Info, inputClass } from "@/components/ui";
import type { View } from "@/lib/ask";
import type { ChatResult } from "@/lib/ask-chat";
import {
  ASK_EVENT,
  type Chips,
  DEFAULT_CHIPS,
  type Filter,
  filtersFor,
  fix,
  type Period,
  type PeriodRange,
  type Response,
  type Sort,
  TOUR_EVENT,
  viewChoices,
} from "@/lib/ask-panel";
import { rowCount } from "@/lib/ask-rows";
import { asText, followUps, summary } from "@/lib/ask-summary";
import { formatDay } from "@/lib/dates";
import { memberName } from "@/lib/member-name";
import { panelMood } from "@/lib/monkey";
import { type Item, paletteItems } from "@/lib/palette";
import { SAMPLE_EVENT, SAMPLE_HREF } from "@/lib/sample-link";
import type { Ticket } from "@/lib/tickets";
import { notUnderstood, understand } from "@/lib/understand";

const WHAT_LABEL: Record<Chips["what"], string> = {
  work: "Tickets and pull requests",
  tickets: "Tickets",
  pulls: "Pull requests",
  reviews: "Reviews",
  presence: "Presence",
  meetings: "Meetings",
  tasks: "Tasks",
};
/** The short name a chip shows. */
const WHAT_SHORT: Record<Chips["what"], string> = {
  work: "Work",
  tickets: "Tickets",
  pulls: "Pull requests",
  reviews: "Reviews",
  presence: "Presence",
  meetings: "Meetings",
  tasks: "Tasks",
};
type Preset = Exclude<Period, PeriodRange>;
const PERIOD_LABEL: Record<Preset, string> = {
  today: "Today",
  d5: "Last 5 working days",
  d10: "Last 10 working days",
  d30: "Last 30 days",
  d90: "Last 90 days",
  sprint: "Sprint so far",
};
/** A period's chip text: the preset's name, or its days ("1 Sep – now", "1–31 Oct"). */
export function periodLabel(period: Period): string {
  if (typeof period === "string") return PERIOD_LABEL[period];
  if (period.to === null) return `${formatDay(period.from)} – now`;
  if (period.from === period.to) return formatDay(period.from);
  const sameMonth = period.from.slice(0, 7) === period.to.slice(0, 7);
  if (sameMonth) return `${formatDay(period.from, { day: "numeric" })}–${formatDay(period.to)}`;
  return `${formatDay(period.from)} – ${formatDay(period.to)}`;
}
const SORT_LABEL: Record<Sort, string> = { longest: "Longest", oldest: "Oldest", recent: "Most recent" };
/** The subjects a sort can apply to. A sort with any other subject sets the subject to work (see change). */
const SORTABLE_WHATS: Chips["what"][] = ["work", "tickets", "pulls"];
const FILTER_LABEL: Record<Filter, string> = {
  all: "All",
  finished: "Finished",
  inProgress: "In progress",
  blocked: "Blocked",
  quiet: "Quiet 3+ working days",
};
const VIEW_LABEL: Record<View, string> = {
  list: "List",
  sideBySide: "Side by side",
  timeline: "Timeline",
  chart: "Chart",
};
const WHATS: Chips["what"][] = ["work", "tickets", "pulls", "reviews", "presence", "meetings", "tasks"];
const PERIODS = Object.keys(PERIOD_LABEL) as Preset[];

/** How long Shlomi talks after an answer arrives. */
const TALK_MS = 2400;
const MENU_ITEM =
  "block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-sunk aria-pressed:font-semibold disabled:text-dim";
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
 * What the panel says after a sentence that has no answer on screen. "noModel" says why no model read it; "unheard"
 * then names the part the plain rules did not understand, with one question that works (it runs when pressed).
 */
type Said =
  | { kind: "noModel"; sample: boolean; unheard: { part: string; suggestion: string } | null }
  | { kind: "failed"; message: string; question: string }
  | { kind: "record" }
  | { kind: "choose"; items: Item[] }
  | { kind: "thinking" }
  | { kind: "note"; text: string }
  | null;

const TICKET_KEY = /^[a-z][a-z0-9]*-\d+$/i;

/** The icon of a view: list, two columns, a day line, bars. */
function ViewIcon({ view }: { view: View }) {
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
        <title>{VIEW_LABEL[view]}</title>
        <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
      </svg>
    );
  }
  if (view === "sideBySide") {
    return (
      <svg {...props}>
        <title>{VIEW_LABEL[view]}</title>
        <rect x="3" y="4" width="8" height="16" rx="1" />
        <rect x="13" y="4" width="8" height="16" rx="1" />
      </svg>
    );
  }
  if (view === "timeline") {
    return (
      <svg {...props}>
        <title>{VIEW_LABEL[view]}</title>
        <path d="M6 3v18M10 7h10M10 17h10" />
        <path d="M6 7h.01M6 17h.01" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <title>{VIEW_LABEL[view]}</title>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  );
}

/**
 * A chip: its value as a small pill that opens its choices in a menu. A press outside, or Escape, closes only the
 * menu: the press does not reach the dialog, and Escape does not close the dialog.
 */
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
  // On the window, not on the menu: an open menu can lose focus, and the dialog would then take Escape.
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
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center rounded-lg border border-line bg-panel px-3 text-sm hover:border-ink [&::-webkit-details-marker]:hidden">
        {value}
      </summary>
      <div className="absolute left-0 top-full z-20 mt-1 grid max-h-64 min-w-52 gap-1 overflow-y-auto rounded-[10px] border border-line bg-panel p-1 shadow-card">
        {children(close)}
      </div>
    </details>
  );
}

/**
 * Ask Shlomi: a text box, the chips that say what was understood, and one answer. The answer comes from /api/ask
 * (read only). Opens on ASK_EVENT. Nothing here changes data; a new recording is only set up, and nothing records
 * until Record is pressed in the form.
 */
export function AskPanel({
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
  const { id: recordingId, status } = useRecorder();
  const demo = useDemo();
  const { muted, setMuted, tour, recording: shlomiRecording, moving } = useShlomi();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [chips, setChips] = useState<Chips>(DEFAULT_CHIPS);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [said, setSaid] = useState<Said>(null);
  const [pick, setPick] = useState<Picked>(NO_PICK);
  const [talking, setTalking] = useState(false);
  // The chat of this opening. Nothing of it is saved.
  const [turns, setTurns] = useState<Turn[]>([]);
  // Counts each Enter, open, close and chip change. A LiteLLM reply applies only if the count has not moved.
  const round = useRef(0);
  // The latest runText (set after it is defined). The open event is registered once, so it calls through this ref.
  const runAsked = useRef<(raw: string, past: Turn[]) => void>(() => undefined);
  const asking = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const items = paletteItems(members, meetings, recordingId, tickets, demo, status);
  const activeMembers = members.filter((m) => m.active).map((m) => ({ id: m.id, name: m.name }));
  // The names shown: a namesake gets its role or number, as on the meeting page.
  const shownMembers = members.filter((m) => m.active).map((m) => ({ id: m.id, name: memberName(m, members) }));
  const chipsKey = JSON.stringify(chips);
  // A new person, subject, period or filter is a new question: the open row is cleared. The view is not.
  const scope = JSON.stringify([chips.who, chips.what, chips.period, chips.filter]);
  const named = pick.scope === scope ? pick.named : null;
  const openId = named?.id ?? null;
  const choose = (id: string | null) => setPick({ scope, named: id === null ? null : { id } });

  useEffect(() => {
    // A typed question from the palette comes along as the detail; a plain event (from Shlomi) opens it empty.
    const show = (e: Event) => {
      const detail = (e as CustomEvent<unknown>).detail;
      round.current++;
      asking.current?.abort();
      const typed = typeof detail === "string" ? detail.slice(0, 500) : "";
      setTurns([]);
      setText(typed);
      setSaid(null);
      setPick(NO_PICK);
      setOpen(true);
      // A typed question is asked at once, as Enter would ask it, with no earlier chat.
      if (typed.trim() !== "") runAsked.current(typed, []);
    };
    window.addEventListener(ASK_EVENT, show);
    return () => window.removeEventListener(ASK_EVENT, show);
  }, []);

  // Asks the answer engine for the chips on screen. Only the latest reply is kept.
  useEffect(() => {
    if (!open) return;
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
  }, [open, chipsKey, attempt]);

  // Shlomi talks for a moment after each new answer. Muted, he stays asleep (see panelMood).
  useEffect(() => {
    if (load.status !== "ok" && turns.length === 0) {
      setTalking(false);
      return;
    }
    setTalking(true);
    const timer = window.setTimeout(() => setTalking(false), TALK_MS);
    return () => window.clearTimeout(timer);
  }, [load, turns]);

  // A row a follow-up opened is opened again if the lead closed it, and brought into view at once (no smooth scroll).
  useEffect(() => {
    if (named === null || load.status !== "ok") return;
    const row = document.querySelector<HTMLDetailsElement>(`[data-row="${CSS.escape(named.id)}"]`);
    if (!row) return;
    row.open = true;
    row.scrollIntoView({ block: "nearest" });
  }, [named, load]);

  /** A question still on its way no longer counts, and the server is told to stop. */
  const drop = () => {
    round.current++;
    asking.current?.abort();
    asking.current = null;
  };
  const change = (next: Partial<Chips>) => {
    drop();
    setSaid(null);
    setChips((c) => {
      const merged: Chips = { ...c, ...next };
      // A sort is about work. A subject that cannot be sorted, chosen now, drops the sort, so the choice sticks; a sort
      // alone ("the longest one") with such a subject asks for work.
      if (merged.sort && !SORTABLE_WHATS.includes(merged.what)) {
        if (next.what !== undefined) {
          merged.sort = null;
          merged.limit = null;
        } else merged.what = "work";
      }
      return fix(merged);
    });
  };
  const close = () => {
    drop();
    setSaid(null);
    setTurns([]);
    setOpen(false);
  };

  /** What happens with a question when no model can read it: its chips when the rules have them, else what they missed. */
  const noModel = (sentence: string, sample: boolean) => {
    const u = understand(sentence, { members: activeMembers, items });
    setTurns([]);
    if (u.kind === "ask") {
      change(u.chips);
      setSaid({ kind: "noModel", sample, unheard: null });
      return;
    }
    const missed = notUnderstood(sentence, activeMembers, items);
    // The whole key is the part: "ORB-999" is not a thing the rules could read.
    const part = TICKET_KEY.test(sentence) ? sentence : missed.part;
    setSaid({ kind: "noModel", sample, unheard: { part, suggestion: missed.suggestion } });
  };

  /** Asks the lead's model. Only a reply from the same round is shown. */
  const ask = (question: string, mine: number, past: Turn[]) => {
    const controller = new AbortController();
    asking.current = controller;
    const note = () => {
      if (mine === round.current) setSaid({ kind: "note", text: "Troop did not answer." });
    };
    const history = past.slice(-6).map((t) => ({ q: t.q, a: t.a.slice(0, 2000) }));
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
          setTurns((t) => [...t, { q: question, a, sources, views }]);
          setSaid(null);
          // The box empties for a follow-up, unless something new was typed meanwhile.
          setText((typed) => (typed.trim() === question ? "" : typed));
        } else if (result?.kind === "noModel") noModel(question, result.sample);
        else if (result?.kind === "failed") setSaid({ kind: "failed", message: result.message, question });
        else note();
      })
      .catch(note);
  };

  const go = (it: Item) => {
    close();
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

  /**
   * Runs one sentence: a page, a ticket, a choice or a recording at once; anything else is a question for the model.
   * `past` is the chat the question follows: the open chat, or none for a question that opens the panel.
   */
  const runText = (raw: string, past: Turn[] = turns) => {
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
      ask(sentence, mine, past);
    }
  };
  useEffect(() => {
    runAsked.current = runText;
  });
  const run = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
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
  const personLabel = list.length === 0 ? "Team" : list.map(nameOfId).filter(Boolean).join(" and ") || "Team";
  const whatValue = [WHAT_SHORT[chips.what], chips.filter === "all" ? "" : FILTER_LABEL[chips.filter]]
    .filter(Boolean)
    .join(" · ");

  // The view that is shown: the chosen one when it makes sense for these chips, else the list.
  const choices = viewChoices(chips);
  const view: View = choices.includes(chips.view) ? chips.view : "list";
  const loaded = load.status === "ok" ? load.response : null;
  const sentence = loaded ? summary(loaded, chips.who, shownMembers) : null;
  const rows = loaded ? rowCount(loaded) : 0;
  const hasRows = rows > 0;
  const copyText = loaded && hasRows ? asText(summary(loaded, chips.who, shownMembers), loaded, shownMembers) : "";
  const follow = loaded ? followUps(chips, loaded, shownMembers).slice(0, 2) : [];
  const notes = loaded ? notesOf(loaded, shownMembers) : [];
  // Under "Since": widen the history in Settings. Not when 180 days are kept and synced; "Sync" when the widening is not synced.
  const reachLabel: string | null =
    reach.historyDays === 180 && reach.synced >= 180
      ? null
      : reach.synced < reach.historyDays
        ? "Sync in Settings"
        : "Look further back";
  // While the answer loads there are no rows yet; the switch still shows, so the pressed button does not vanish.
  const showViews = choices.length > 1 && !(loaded !== null && view === "list" && rows < 2);

  return (
    <Dialog variant="card" bare open={open} onClose={close} title="Ask Shlomi">
      <div
        data-ask-band
        className="-mx-4 -mt-4 rounded-t-[10px] bg-side px-4 py-3 text-side-ink [&_[data-talk-rec]]:text-side-dim [&_[role=status]]:text-side-dim sm:-mx-5 sm:-mt-5 sm:px-5"
      >
        <TalkButton
          className="pr-10"
          recording={recordingId !== 0 || shlomiRecording}
          mood={panelMood({
            muted,
            thinking: said?.kind === "thinking" || load.status === "loading",
            answered: said !== null || talking,
          })}
          moving={moving}
          onText={(heard) => {
            // What was heard fills the box; Enter still runs it as typed text, so a word can be fixed first.
            drop();
            setSaid(null);
            setText(heard.slice(0, 500));
            field.current?.focus();
          }}
        >
          <input
            ref={(el) => {
              // The dialog focuses the first element with autofocus when it opens.
              el?.setAttribute("autofocus", "");
              field.current = el;
            }}
            type="text"
            aria-label="Ask Shlomi"
            dir="auto"
            autoComplete="off"
            placeholder="Ask about your team"
            value={text}
            maxLength={500}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={run}
            className={`${inputClass} w-full pr-12`}
          />
        </TalkButton>
      </div>

      {turns.length > 0 && (
        <div className="mt-4 grid gap-3">
          <button
            type="button"
            className="justify-self-start text-sm text-dim underline underline-offset-2"
            onClick={() => {
              drop();
              setSaid(null);
              setTurns([]);
            }}
          >
            Back to overview
          </button>
          <AskChat turns={turns} onClose={close} />
          <p className="text-xs text-dim">Sent to your LiteLLM server</p>
        </div>
      )}

      {said?.kind === "thinking" && (
        <p className="mt-3 text-sm text-dim" role="status">
          Thinking…
        </p>
      )}
      {said?.kind === "note" && (
        <div className="mt-3 text-sm" role="status">
          <Explain text={said.text} />
        </div>
      )}
      {said?.kind === "failed" && (
        <div className="mt-3 grid justify-items-start gap-2 text-sm" role="status">
          <div>
            <Explain text={said.message} />
          </div>
          <button type="button" className={toggleClass} onClick={() => runText(said.question)}>
            Retry
          </button>
        </div>
      )}
      {said?.kind === "noModel" && (
        <div className="mt-3 grid gap-2 text-sm">
          <p className="flex flex-wrap items-center gap-3">
            {said.sample ? "Sample data is not sent to a model" : "No model is set"}
            <button
              type="button"
              className="text-dim underline underline-offset-2"
              onClick={() => {
                close();
                router.push("/settings#llm");
              }}
            >
              Connect LiteLLM
            </button>
          </p>
          {said.unheard && (
            <>
              {said.unheard.part !== "" && <p>{`Not understood: “${said.unheard.part}”`}</p>}
              <button
                type="button"
                className={`${toggleClass} justify-self-start`}
                onClick={() => {
                  const next = said.unheard?.suggestion ?? "";
                  setText(next);
                  runText(next);
                }}
              >
                {said.unheard.suggestion}
              </button>
            </>
          )}
        </div>
      )}
      {said?.kind === "choose" && (
        <ul className="mt-3 grid gap-1">
          {said.items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                onClick={() => go(it)}
                className="w-full rounded-md px-3 py-2 text-left hover:bg-sunk"
              >
                <bdi>{it.label}</bdi> {it.hint && <bdi className="text-xs text-dim">{it.hint}</bdi>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {said?.kind === "record" && (
        <div className="mt-3 rounded-md border border-line p-3">
          {recordingId !== 0 ? (
            <>
              <p className="text-sm">A recording is already running.</p>
              {recording && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {/* The same target as the palette: the sample team goes to Settings, not to a recording. */}
                  <button type="button" onClick={() => go(recording)} className={buttonClass.primary}>
                    Go to recording
                  </button>
                  <span className="text-xs text-dim">{recording.hint}</span>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="text-sm">
                Start a recording? This opens the new meeting form. Nothing records until you press Record there.
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    close();
                    router.push(`/meetings?new=${Date.now()}`);
                  }}
                  className={buttonClass.primary}
                >
                  Yes, set it up
                </button>
                <button type="button" onClick={() => setSaid(null)} className={buttonClass.plain}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {turns.length === 0 && (load.status === "loading" || sentence !== null) && (
        <div className="mt-4 flex items-start gap-2">
          <p className={`text-[15px] ${load.status === "loading" ? "text-dim" : ""}`} role="status">
            {load.status === "loading" ? "Looking…" : sentence}
          </p>
          {notes.length > 0 && (
            <Info label="About this answer">
              <ul className="grid gap-2">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </Info>
          )}
        </div>
      )}

      <div className={turns.length === 0 ? "mt-4 flex flex-wrap items-center gap-2" : "hidden"}>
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
                Team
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
                          aria-label={`Remove ${m.name}`}
                          title={`Remove ${m.name}`}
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
                          aria-label={`Add ${m.name}`}
                          title={`Add ${m.name}`}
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

        <ChipMenu value={periodLabel(chips.period)}>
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
                {PERIOD_LABEL[p]}
              </button>
            ))
          }
        </ChipMenu>

        {chips.sort && (
          <span className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line bg-panel pl-3 pr-1 text-sm">
            {`${SORT_LABEL[chips.sort]}${chips.limit ? ` · ${chips.limit}` : ""}`}
            <button
              type="button"
              aria-label="Remove sort"
              title="Remove sort"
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
                  {WHAT_LABEL[w]}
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
                  {FILTER_LABEL[f]}
                </button>
              ))}
            </>
          )}
        </ChipMenu>

        {showViews && (
          <fieldset aria-label="View" className="ml-auto flex gap-1">
            {choices.map((v) => (
              <button
                key={v}
                type="button"
                aria-label={VIEW_LABEL[v]}
                title={VIEW_LABEL[v]}
                aria-pressed={view === v}
                onClick={() => change({ view: v })}
                className="grid size-9 place-items-center rounded-md border border-line bg-panel text-dim hover:text-ink aria-pressed:border-ink aria-pressed:bg-sunk aria-pressed:text-ink"
              >
                <ViewIcon view={v} />
              </button>
            ))}
          </fieldset>
        )}
      </div>

      <div className={turns.length === 0 ? "mt-4" : "hidden"}>
        {loaded?.since && (
          <p className="mb-3 flex flex-wrap items-center gap-3 text-sm text-dim">
            {`Since ${formatDay(loaded.since)}`}
            {reachLabel !== null && (
              <button
                type="button"
                className="text-ink underline underline-offset-2"
                onClick={() => {
                  close();
                  // Syncing is on the Connections tab; the history window is on the Workflow tab.
                  router.push(
                    reachLabel === "Sync in Settings"
                      ? "/settings?tab=connections"
                      : "/settings?tab=workflow#historyDays",
                  );
                }}
              >
                {reachLabel}
              </button>
            )}
          </p>
        )}
        {loaded && <AskAnswer response={loaded} members={shownMembers} view={view} openId={openId ?? undefined} />}
        {load.status === "error" && <p className="text-dim">{load.message}</p>}
        {load.status === "failed" && (
          <p className="flex flex-wrap items-center gap-3 text-dim">
            Troop did not answer.
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="underline">
              Retry
            </button>
          </p>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(turns.length === 0 ? follow : []).map((f) =>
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
        {turns.length === 0 && hasRows && <CopyButton key={copyText} text={copyText} />}
        <span className="ml-auto flex flex-wrap gap-4 text-xs text-dim">
          <button type="button" onClick={() => setMuted(!muted)} className="underline underline-offset-2">
            {muted ? "Wake Shlomi" : "Mute Shlomi"}
          </button>
          {tour.length > 0 && (
            <button
              type="button"
              onClick={() => {
                close();
                window.dispatchEvent(new Event(TOUR_EVENT));
              }}
              className="underline underline-offset-2"
            >
              Show me around
            </button>
          )}
        </span>
      </div>
    </Dialog>
  );
}
