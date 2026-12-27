"use client";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useRecorder } from "@/app/meetings/recorder";
import { CopyButton } from "@/app/standup/copy";
import { AskAnswer } from "@/components/ask-answer";
import { AskTiles, toggleClass } from "@/components/ask-tiles";
import { Dialog } from "@/components/dialog";
import { Explain } from "@/components/explain";
import { useShlomi } from "@/components/monkey";
import { useDemo } from "@/components/shell-context";
import { TalkButton } from "@/components/talk-button";
import { inputClass } from "@/components/ui";
import type { View } from "@/lib/ask";
import type { Free } from "@/lib/ask-free";
import {
  ASK_EVENT,
  type Chips,
  DEFAULT_CHIPS,
  type Filter,
  filtersFor,
  fix,
  type Period,
  type Response,
  TOUR_EVENT,
  viewsFor,
} from "@/lib/ask-panel";
import { asText, filterResponse, followUps, summary, tiles } from "@/lib/ask-summary";
import { panelMood } from "@/lib/monkey";
import { type Item, paletteItems } from "@/lib/palette";
import { SAMPLE_EVENT, SAMPLE_HREF } from "@/lib/sample-link";
import type { Ticket } from "@/lib/tickets";
import { understand } from "@/lib/understand";

const WHAT_LABEL: Record<Chips["what"], string> = {
  work: "Tickets and pull requests",
  tickets: "Tickets",
  pulls: "Pull requests",
  reviews: "Reviews",
  presence: "Presence",
  meetings: "Meetings",
  tasks: "Tasks",
};
const PERIOD_LABEL: Record<Period, string> = {
  today: "Today",
  d5: "Last 5 working days",
  d10: "Last 10 working days",
  d30: "Last 30 days",
  d90: "Last 90 days",
  sprint: "Sprint so far",
};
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
const PERIODS = Object.keys(PERIOD_LABEL) as Period[];

const selectClass = "min-h-9 rounded-md border border-line bg-panel px-2 text-sm";
/** How long Shlomi talks after an answer arrives. */
const TALK_MS = 2400;

/** The tile and the open row. They belong to one question (`scope`), so a new question leaves them behind. */
interface Picked {
  scope: string;
  tile: string | null;
  openId: string | null;
  /** Counts each press that names a row, so a press opens that row again after the lead closed it. */
  asked: number;
}
const NO_PICK: Picked = { scope: "", tile: null, openId: null, asked: 0 };

type Load =
  | { status: "loading" }
  | { status: "ok"; response: Response }
  | { status: "error"; message: string }
  | { status: "failed" };

/** What the panel says after a sentence that does not lead to a page, a ticket, or a chip change. */
type Said =
  | { kind: "unknown" }
  | { kind: "record" }
  | { kind: "choose"; items: Item[] }
  | { kind: "thinking" }
  | { kind: "note"; text: string }
  | null;

const STILL_WORKS = "These still work: open Sprint, find ORB-12, what is blocked, start a recording.";
const CANNOT =
  "I can't show that. I can show tickets, pull requests, reviews, presence, meetings or tasks, for the team or people on it, for today, the last 5 or 10 working days, 30 or 90 days, or the sprint. I can't change data.";
const TICKET_KEY = /^[a-z][a-z0-9]*-\d+$/i;

/**
 * Ask Shlomi: a text box and changeable chips. The answer comes from /api/ask (read only) and says where each part
 * comes from. Opens on ASK_EVENT. Nothing here changes data; a new recording is only set up, and nothing records
 * until Record is pressed in the form.
 */
export function AskPanel({
  members,
  meetings,
  tickets,
}: {
  members: { id: number; name: string; role: string; active: boolean }[];
  meetings: { id: number; title: string; day: string }[];
  tickets: Ticket[];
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
  // Counts each Enter, open, close and chip change. A LiteLLM reply applies only if the count has not moved.
  const round = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  const items = paletteItems(members, meetings, recordingId, tickets, demo, status);
  const activeMembers = members.filter((m) => m.active).map((m) => ({ id: m.id, name: m.name }));
  const chipsKey = JSON.stringify(chips);
  // A new person, subject, period or filter is a new question: the tile and open row are cleared. The view is not.
  const scope = JSON.stringify([chips.who, chips.what, chips.period, chips.filter]);
  const sameQuestion = pick.scope === scope;
  const tile = sameQuestion ? pick.tile : null;
  const openId = sameQuestion ? pick.openId : null;
  const choose = (next: { tile?: string | null; openId?: string | null }) =>
    setPick({
      scope,
      tile: next.tile !== undefined ? next.tile : tile,
      openId: next.openId !== undefined ? next.openId : openId,
      asked: next.openId !== undefined ? pick.asked + 1 : pick.asked,
    });

  useEffect(() => {
    const show = () => {
      round.current++;
      setText("");
      setSaid(null);
      setPick(NO_PICK);
      setOpen(true);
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
    if (load.status !== "ok") {
      setTalking(false);
      return;
    }
    setTalking(true);
    const timer = window.setTimeout(() => setTalking(false), TALK_MS);
    return () => window.clearTimeout(timer);
  }, [load]);

  // A row a follow-up opened is opened again if the lead closed it, and brought into view at once (no smooth scroll).
  useEffect(() => {
    if (openId === null || load.status !== "ok") return;
    const row = document.querySelector<HTMLDetailsElement>(`[data-row="${CSS.escape(openId)}"]`);
    if (!row) return;
    row.open = true;
    row.scrollIntoView({ block: "nearest" });
  }, [openId, load, pick.asked]);

  const change = (next: Partial<Chips>) => {
    round.current++;
    setSaid(null);
    setChips((c) => fix({ ...c, ...next }));
  };
  const close = () => {
    round.current++;
    setOpen(false);
  };

  /** Asks LiteLLM what a sentence the plain rules missed means. Only a reply from the same round is shown. */
  const askFree = (sentence: string, mine: number) => {
    const say = (line: string) => {
      if (mine === round.current) setSaid({ kind: "note", text: line });
    };
    fetch("/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sentence }),
    })
      .then(async (r) => {
        const free = r.ok ? ((await r.json()) as Free) : null;
        if (mine !== round.current) return;
        if (free?.kind === "chips") {
          setChips(fix(free.chips));
          say("Here is what I understood. Change anything below.");
        } else if (free?.kind === "cannot") say(CANNOT);
        else if (free?.kind === "noModel")
          say(
            `I didn't understand that. Free sentences need a model: ${demo ? "switch to your own data and connect LiteLLM" : "connect LiteLLM under Settings"}. ${STILL_WORKS}`,
          );
        else if (free?.kind === "failed") {
          // The sentence first, with the note that the rest still works; the facts after it, under Details.
          const [sentence, ...facts] = free.message.split("\n\n");
          say(`${sentence} ${STILL_WORKS}${facts.length ? `\n\n${facts.join("\n\n")}` : ""}`);
        } else say(`Muster did not answer. ${STILL_WORKS}`);
      })
      .catch(() => say(`Muster did not answer. ${STILL_WORKS}`));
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

  const run = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    round.current++;
    const mine = round.current;
    const u = understand(text, { members: activeMembers, items });
    setSaid(null);
    const sentence = text.trim();
    if (u.kind === "go") go(u.item);
    else if (u.kind === "choose") setSaid({ kind: "choose", items: u.items });
    else if (u.kind === "ask") change(u.chips);
    else if (u.kind === "record") setSaid({ kind: "record" });
    else if (sentence === "" || TICKET_KEY.test(sentence)) setSaid({ kind: "unknown" });
    else {
      setSaid({ kind: "thinking" });
      askFree(sentence, mine);
    }
  };

  // The people chosen, in order. Select i changes or removes only person i; each select leaves out the others' people.
  const list: number[] = chips.who === "team" ? [] : chips.who;
  const choices = (index: number) => activeMembers.filter((m) => !list.some((id, i) => i !== index && id === m.id));
  const setWho = (index: number, value: string) => {
    if (value === "team") {
      change({ who: "team" });
      return;
    }
    const next = [...list];
    if (value === "") next.splice(index, 1);
    else if (index < next.length) next[index] = Number(value);
    else next.push(Number(value));
    change({ who: next.length === 0 ? "team" : next });
  };
  const recording = items.find((i) => i.id === "recording");

  // The sentence, tiles and follow-ups are about the whole answer. The rows follow the tile, and tiles are not in chart view.
  const loaded = load.status === "ok" ? load.response : null;
  const sentence = loaded ? summary(loaded, chips.who, activeMembers) : null;
  const countTiles = loaded && chips.view !== "chart" ? tiles(loaded) : [];
  const shown = loaded ? filterResponse(loaded, chips.view === "chart" ? null : tile) : null;
  const hasRows = shown?.parts.some((p) => p.answer.items.length > 0 || (p.answer.reviews?.rows.length ?? 0) > 0);
  const copyText = shown && hasRows ? asText(summary(shown, chips.who, activeMembers), shown, activeMembers) : "";
  const follow = loaded ? followUps(chips, loaded, activeMembers).slice(0, 2) : [];

  return (
    <Dialog variant="wide" open={open} onClose={close} title="Ask Shlomi">
      <div className="flex flex-wrap items-center gap-3">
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
          placeholder="Ask about your team, or say open Sprint, find ORB-12, what is blocked"
          value={text}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={run}
          className={`${inputClass} min-w-0 flex-1 basis-64`}
        />
        <TalkButton
          recording={recordingId !== 0 || shlomiRecording}
          mood={panelMood({
            muted,
            thinking: said?.kind === "thinking" || load.status === "loading",
            answered: said !== null || talking,
          })}
          moving={moving}
          onText={(heard) => {
            // What was heard fills the box; Enter still runs it as typed text, so a word can be fixed first.
            round.current++;
            setSaid(null);
            setText(heard.slice(0, 500));
            field.current?.focus();
          }}
        />
      </div>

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
      {said?.kind === "unknown" && (
        <p className="mt-3 text-sm">
          I didn&apos;t understand that. Try: open Sprint, find ORB-12, what is blocked, start a recording. I can&apos;t
          change data.
        </p>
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
                  <button
                    type="button"
                    onClick={() => go(recording)}
                    className="rounded-md bg-ink px-3 py-1 text-panel"
                  >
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
                  className="rounded-md bg-ink px-3 py-1 text-panel"
                >
                  Yes, set it up
                </button>
                <button type="button" onClick={() => setSaid(null)} className="rounded-md border border-line px-3 py-1">
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {(load.status === "loading" || sentence !== null) && (
        <p className={`mt-3 text-sm ${load.status === "loading" ? "text-dim" : ""}`} role="status">
          {load.status === "loading" ? "Looking…" : sentence}
        </p>
      )}

      <fieldset className="mt-4 flex flex-wrap gap-2" aria-label="What to ask about">
        <label className="grid gap-1 text-xs text-dim">
          Person
          <select
            value={list[0] !== undefined ? String(list[0]) : "team"}
            onChange={(e) => setWho(0, e.target.value)}
            className={selectClass}
          >
            <option value="team">Team</option>
            {choices(0).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        {list.slice(1).map((id, k) => (
          <label key={id} className="grid gap-1 text-xs text-dim">
            and
            <select value={id} onChange={(e) => setWho(k + 1, e.target.value)} className={selectClass}>
              <option value="">None</option>
              {choices(k + 1).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        ))}
        {list.length === 1 && (
          <label className="grid gap-1 text-xs text-dim">
            and
            <select value="" onChange={(e) => setWho(1, e.target.value)} className={selectClass}>
              <option value="">None</option>
              {choices(1).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="grid gap-1 text-xs text-dim">
          What
          <select
            value={chips.what}
            onChange={(e) => change({ what: e.target.value as Chips["what"] })}
            className={selectClass}
          >
            {WHATS.map((w) => (
              <option key={w} value={w}>
                {WHAT_LABEL[w]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-dim">
          Period
          <select
            value={chips.period}
            onChange={(e) => change({ period: e.target.value as Period })}
            className={selectClass}
          >
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {PERIOD_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-dim">
          Filter
          <select
            value={chips.filter}
            onChange={(e) => change({ filter: e.target.value as Filter })}
            className={selectClass}
          >
            {filtersFor(chips.what).map((f) => (
              <option key={f} value={f}>
                {FILTER_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
      </fieldset>

      {countTiles.length > 0 && (
        <div className="mt-4">
          <AskTiles tiles={countTiles} selected={tile} onSelect={(id) => choose({ tile: id })} />
        </div>
      )}
      <fieldset className="mt-3 flex min-w-0 flex-wrap gap-2" aria-label="View">
        {viewsFor(chips.what).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={chips.view === v}
            onClick={() => change({ view: v })}
            className={toggleClass}
          >
            {VIEW_LABEL[v]}
          </button>
        ))}
      </fieldset>

      <div className="mt-5">
        {shown && <AskAnswer response={shown} members={activeMembers} view={chips.view} openId={openId ?? undefined} />}
        {load.status === "error" && <p className="text-dim">{load.message}</p>}
        {load.status === "failed" && (
          <p className="flex flex-wrap items-center gap-3 text-dim">
            Muster did not answer.
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="underline">
              Retry
            </button>
          </p>
        )}
      </div>

      {follow.length > 0 || hasRows ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {follow.map((f) =>
            f.kind === "stuck" ? (
              <button
                key={f.label}
                type="button"
                className={toggleClass}
                onClick={() => {
                  choose({ tile: "tickets-blocked", openId: f.id });
                  if (chips.view === "chart") change({ view: "list" });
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
          {hasRows && <CopyButton key={copyText} text={copyText} />}
        </div>
      ) : null}

      <footer className="mt-6 flex flex-wrap gap-4 border-t border-line pt-3 text-sm">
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
      </footer>
    </Dialog>
  );
}
