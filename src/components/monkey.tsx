"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, type PropsWithChildren, type RefObject, useContext, useEffect, useRef, useState } from "react";
import { useRecorder } from "@/app/meetings/recorder";
import { ASK_EVENT, TOUR_EVENT } from "@/lib/ask-panel";
import { toDay } from "@/lib/dates";
import {
  EMPTY_MEMORY,
  HEADS_UP_EVERY_MS,
  HEADS_UP_KEY,
  type HeadsUp,
  type Memory,
  note,
  openItems,
  pickHeadsUp,
  readMemory,
  snooze,
} from "@/lib/headsup";
import {
  BEAT_MS,
  CHEER_PARTY_MS,
  type Cheer,
  cheeredCookie,
  findTarget,
  type Mood,
  monkeyCookie,
  POSES,
  poseFor,
  readCheered,
  readMuted,
  tiltFor,
} from "@/lib/monkey";
import { isPaletteKey } from "@/lib/palette";
import { watchAwake } from "@/lib/rest";
import { SAMPLE_HREF } from "@/lib/sample-link";

type MonkeyState = {
  muted: boolean;
  setMuted: (muted: boolean) => void;
  /** The wordless party of a clean sprint: the face in the Ask Shlomi box hops. */
  party: boolean;
  moving: boolean;
  /** The one heads-up to show now; null when muted, while recording, or when there is none. */
  headsUp: HeadsUp | null;
  /** Up to three open items for a tour; empty when muted or while recording. */
  tour: HeadsUp[];
  /** Whether a meeting is being recorded, here or in another tab. */
  recording: boolean;
  onSnooze: (item: HeadsUp) => void;
};

/** The mute, the tour, the party and whether a meeting is being recorded, for the Ask Shlomi panel and box. */
export function useShlomi(): {
  muted: boolean;
  setMuted: (muted: boolean) => void;
  tour: HeadsUp[];
  recording: boolean;
  moving: boolean;
  party: boolean;
} {
  const { muted, setMuted, tour, recording, moving, party } = useContext(MonkeyContext);
  return { muted, setMuted, tour, recording, moving, party };
}

/** Without a provider Shlomi is awake, quiet and still, so pages render on their own. */
const MonkeyContext = createContext<MonkeyState>({
  muted: false,
  setMuted: () => {},
  party: false,
  moving: false,
  headsUp: null,
  tour: [],
  recording: false,
  onSnooze: () => {},
});

const writeCookie = (value: string) => {
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from some current browsers
  document.cookie = value;
};

/** The memory as the browser keeps it, or the page's own copy when the browser refuses to read. */
function readStored(fallback: Memory): Memory {
  try {
    return readMemory(localStorage.getItem(HEADS_UP_KEY));
  } catch {
    return fallback;
  }
}

/** Saves the memory. When the browser refuses, the page keeps it in state only. */
function writeStored(mem: Memory) {
  try {
    localStorage.setItem(HEADS_UP_KEY, JSON.stringify(mem));
  } catch {
    // Kept in the page's state.
  }
}

/** Changes the memory, starting from what is stored now, and keeps the result. */
function change(ref: { current: Memory }, set: (m: Memory) => void, update: (m: Memory) => Memory) {
  const next = update(readStored(ref.current));
  ref.current = next;
  writeStored(next);
  set(next);
}

/**
 * Holds the mute (kept in a cookie, so the server knows it on first paint), whether he moves, the heads-ups, the tour
 * and the party. A clean sprint gets a wordless party, once.
 */
export function MonkeyProvider({
  muted: initial,
  cheer = null,
  children,
}: PropsWithChildren<{ muted: boolean; cheer?: Cheer | null }>) {
  const [muted, setMutedState] = useState(initial);
  const [party, setParty] = useState(false);
  const [moving, setMoving] = useState(false);
  const [items, setItems] = useState<HeadsUp[]>([]);
  const [serverRecording, setServerRecording] = useState(false);
  const [memory, setMemory] = useState<Memory>(EMPTY_MEMORY);
  const memoryNow = useRef<Memory>(EMPTY_MEMORY);
  const path = usePathname() ?? "";
  const recorderId = useRecorder().id;
  const recording = serverRecording || recorderId !== 0;
  const quiet = muted || recording;
  const headsUp = quiet ? null : pickHeadsUp(items, memory, toDay(new Date()), path);
  const tour = quiet ? [] : openItems(items, memory).slice(0, 3);
  const cheerId = cheer?.id ?? null;

  // Shlomi moves while the page is shown and someone is using it. Hidden or idle, he rests: no timer runs for him.
  useEffect(() => {
    const rest = (awake: boolean) => {
      setMoving(awake);
      document.documentElement.toggleAttribute("data-rest", !awake);
    };
    rest(!document.hidden);
    const stop = watchAwake(window, document, rest);
    return () => {
      stop();
      document.documentElement.removeAttribute("data-rest");
    };
  }, []);

  // Renews the mute cookie of a muted Shlomi and the cheered sprint, and picks up a mute or wake made in another tab.
  useEffect(() => {
    if (initial) writeCookie(monkeyCookie(true));
    const cheered = readCheered(document.cookie);
    if (cheered !== null) writeCookie(cheeredCookie(cheered));
    const onVisible = () => {
      if (!document.hidden) setMutedState(readMuted(document.cookie));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [initial]);

  // A clean sprint not cheered yet gets a wordless party for ten seconds. The cookie is written first, so a second
  // run (Strict Mode) does not start it again. The timer is not cleared, so the party always ends.
  useEffect(() => {
    if (cheerId === null || muted || readCheered(document.cookie) === cheerId) return;
    writeCookie(cheeredCookie(cheerId));
    setParty(true);
    window.setTimeout(() => setParty(false), CHEER_PARTY_MS);
  }, [cheerId, muted]);

  // Asks for the heads-ups on load, on each page change and when the tab is shown. While Shlomi is awake it asks every
  // few minutes; on waking from rest it asks only when the last answer is older than that. Nothing is asked while he
  // rests or the tab is hidden. A failed request keeps what was there before.
  const asked = useRef({ path: "", at: 0 });
  useEffect(() => {
    const load = () => {
      if (document.hidden) return;
      asked.current = { path, at: Date.now() };
      fetch(`/api/headsup?page=${encodeURIComponent(path)}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ recording?: unknown; items?: unknown }>) : null))
        .then((data) => {
          // An answer for a page that has been left is dropped. Re-running on wake does not drop it.
          if (asked.current.path !== path || !data || !Array.isArray(data.items)) return;
          // Another tab may have shown or snoozed something since.
          const stored = readStored(memoryNow.current);
          memoryNow.current = stored;
          setMemory(stored);
          setItems(data.items as HeadsUp[]);
          setServerRecording(data.recording === true);
        })
        .catch(() => {});
    };
    const pageChanged = asked.current.path !== path;
    if (pageChanged || (moving && Date.now() - asked.current.at >= HEADS_UP_EVERY_MS)) load();
    const timer = moving ? setInterval(load, HEADS_UP_EVERY_MS) : undefined;
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [path, moving]);

  // Reads the memory the browser kept, once the page is in the browser.
  useEffect(() => {
    const stored = readStored(memoryNow.current);
    memoryNow.current = stored;
    setMemory(stored);
  }, []);

  // Showing an item remembers it, so that it is not shown as new again the same day.
  useEffect(() => {
    if (headsUp) change(memoryNow, setMemory, (m) => note(m, headsUp, toDay(new Date())));
  }, [headsUp]);

  const setMuted = (next: boolean) => {
    setMutedState(next);
    writeCookie(monkeyCookie(next));
  };

  const onSnooze = (item: HeadsUp) => change(memoryNow, setMemory, (m) => snooze(m, item));

  return (
    <MonkeyContext.Provider value={{ muted, setMuted, party, moving, headsUp, tour, recording, onSnooze }}>
      {children}
    </MonkeyContext.Provider>
  );
}

/**
 * The picture alone: four stacked pictures, one shown at a time and cross-faded. All four are mounted, so the browser
 * loads them up front. Only transforms move him. Its class names drive the animations in globals.css.
 */
export function MonkeyArt({ mood, moving }: { mood: Mood; moving: boolean }) {
  const [beat, setBeat] = useState(false);
  const tilt = useRef<HTMLSpanElement>(null);
  const pose = poseFor(mood, beat);

  // A talk alternates between the talking and the happy picture. Nothing runs when hidden or with reduced motion.
  useEffect(() => {
    if (!moving || (mood !== "talking" && mood !== "point")) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setBeat((b) => !b), BEAT_MS);
    return () => {
      clearInterval(timer);
      setBeat(false);
    };
  }, [moving, mood]);

  // He leans toward the pointer, at most one frame at a time. Nothing runs asleep, hidden or with reduced motion.
  useEffect(() => {
    const el = tilt.current;
    if (!moving || mood === "sleep" || !el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let at = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => {
      at = { x: e.clientX, y: e.clientY };
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const r = el.getBoundingClientRect();
        const t = tiltFor(at.x - (r.left + r.width / 2), at.y - (r.top + r.height / 2));
        el.style.transform = `perspective(400px) rotateX(${t.x}deg) rotateY(${t.y}deg)`;
      });
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
      el.style.transform = "";
    };
  }, [moving, mood]);

  return (
    <span aria-hidden className={`monkey ${mood}${moving ? " moving" : ""}`}>
      <span className="monkey-shadow" />
      <span ref={tilt} className="monkey-tilt">
        <span className="monkey-float">
          <span className="monkey-breath">
            {POSES.map((p) => (
              <img
                key={p}
                src={`/shlomi/${p}.webp`}
                alt=""
                width={384}
                height={400}
                draggable={false}
                data-on={pose === p || undefined}
              />
            ))}
          </span>
        </span>
        <span className="monkey-hit" />
      </span>
      {mood === "alert" && <span className="monkey-bang">!</span>}
    </span>
  );
}

/** What he is talking about: one heads-up, or a tour through up to three open items. */
type Talk = { kind: "heads"; item: HeadsUp } | { kind: "tour"; items: HeadsUp[]; at: number };

/**
 * Shlomi's notes, beside the Ask Shlomi box in the top bar. A heads-up shows as a small spark dot on his face; a click
 * on the face opens it as a card under the box. The footer's "Show me around" opens the card at its first item.
 * A new page, a vanished item, recording, mute, Escape, a click outside or Ctrl/Cmd+K closes the card.
 */
export function ShlomiNotes({ box }: { box: RefObject<HTMLButtonElement | null> }) {
  const { muted, setMuted, headsUp, tour, recording, onSnooze } = useContext(MonkeyContext);
  const path = usePathname() ?? "";
  const quiet = muted || recording;
  const headsUpId = headsUp?.id ?? null;
  const [talk, setTalk] = useState<Talk | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const current: HeadsUp | null =
    talk === null ? null : talk.kind === "heads" ? talk.item : (talk.items[talk.at] ?? null);
  const aimHref = current?.href ?? null;
  const aimName = current?.ref ?? "";

  // Finds what the card talks about in the page, scrolls to it when it is off screen on wide screens, and outlines it.
  useEffect(() => {
    const main = document.querySelector("main");
    const el = main && aimHref !== null ? findTarget(main, { href: aimHref, ref: aimName }) : null;
    if (!el) return;
    if (window.matchMedia("(min-width: 1024px)").matches) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: "center" });
    }
    el.setAttribute("data-tip-on", "");
    return () => el.removeAttribute("data-tip-on");
  }, [aimHref, aimName]);

  // The footer's "Show me around" starts the tour here, where the card lives.
  useEffect(() => {
    const start = () => {
      if (tour.length > 0) setTalk({ kind: "tour", items: tour, at: 0 });
    };
    window.addEventListener(TOUR_EVENT, start);
    return () => window.removeEventListener(TOUR_EVENT, start);
  }, [tour]);

  // A new page closes the card. Focus inside it moves to the box first.
  const pagePath = useRef(path);
  useEffect(() => {
    if (pagePath.current === path) return;
    pagePath.current = path;
    // The card is still on the page here, so focus inside it can be moved before it goes.
    if (wrap.current?.contains(document.activeElement)) box.current?.focus();
    setTalk(null);
  }, [path, box]);
  // A card also closes when its item goes, or when Shlomi is quiet.
  useEffect(() => {
    if (talk === null || !(quiet || (talk.kind === "heads" && talk.item.id !== headsUpId))) return;
    if (wrap.current?.contains(document.activeElement)) box.current?.focus();
    setTalk(null);
  }, [talk, quiet, headsUpId, box]);

  // Escape closes the card and the focus goes back to the box. Ctrl/Cmd+K closes it too, and the palette opens.
  // A click outside closes it.
  useEffect(() => {
    if (talk === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (isPaletteKey(e)) setTalk(null);
      // An Escape already used elsewhere is left alone: an open Info note (the browser closes only that note),
      // or a key an input has handled and prevented.
      else if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(":popover-open")) {
        setTalk(null);
        box.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setTalk(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [talk, box]);

  // A click on the face closes an open card, or else opens the heads-up.
  const onFace = () => {
    if (talk !== null) {
      setTalk(null);
      if (!headsUp) box.current?.focus();
    } else if (headsUp) setTalk({ kind: "heads", item: headsUp });
  };

  const mute = () => {
    setTalk(null);
    setMuted(true);
    box.current?.focus();
  };

  const ask = () => {
    setTalk(null);
    box.current?.focus();
    window.dispatchEvent(new Event(ASK_EVENT));
  };

  // Snooze, or following the link, leaves the item quiet. In a tour he moves on to the next one.
  const leave = (item: HeadsUp) => {
    onSnooze(item);
    if (talk?.kind === "tour") {
      const rest = talk.items.filter((x) => x.id !== item.id);
      setTalk(rest.length > 0 ? { kind: "tour", items: rest, at: Math.min(talk.at, rest.length - 1) } : null);
    } else setTalk(null);
    box.current?.focus();
  };

  const next = () => {
    if (talk?.kind !== "tour") return;
    if (talk.at >= talk.items.length - 1) {
      setTalk(null);
      box.current?.focus();
    } else setTalk({ ...talk, at: talk.at + 1 });
  };

  // The face button: a spark dot when there is a heads-up. In a tour with no heads-up it is only a label.
  const face =
    headsUp || talk !== null ? (
      <button
        type="button"
        aria-label={headsUp ? "Shlomi, 1 heads-up" : "Shlomi"}
        aria-expanded={talk !== null}
        onClick={onFace}
        className="absolute left-2 top-[7px] size-[26px] rounded-md"
      >
        {headsUp && (
          <span
            aria-hidden
            data-mark
            className="absolute -right-1 -top-1 size-2.5 rounded-full bg-spark ring-2 ring-side-raised"
          />
        )}
      </button>
    ) : null;

  const card =
    talk !== null && current !== null ? (
      <HeadsUpBubble
        item={current}
        next={
          talk.kind === "tour"
            ? { label: talk.at >= talk.items.length - 1 ? "Done" : "Next", onClick: next }
            : undefined
        }
        onOpen={() => leave(current)}
        onSnooze={() => leave(current)}
        onMute={mute}
        onAsk={talk.kind === "heads" ? ask : undefined}
      />
    ) : null;

  return (
    <div ref={wrap} className="contents">
      {face}
      {card}
    </div>
  );
}

/**
 * One item and what to do about it, as a card under the Ask Shlomi box: its text, one button that goes to the thing,
 * Snooze and Mute, and Next in a tour. Following the link counts as a snooze. Outside links open in a new tab; the
 * sample dialog link is local.
 */
export function HeadsUpBubble({
  item,
  next,
  onOpen,
  onSnooze,
  onMute,
  onAsk,
}: {
  item: HeadsUp;
  next?: { label: string; onClick: () => void };
  onOpen: () => void;
  onSnooze: () => void;
  onMute: () => void;
  /** Opens Ask Shlomi from a heads-up. Left out in a tour. */
  onAsk?: () => void;
}) {
  const action = "mt-2 inline-block rounded-md bg-brand px-3 py-1 font-medium text-on-brand";
  const external = /^https?:\/\//.test(item.href) || item.href === SAMPLE_HREF;
  return (
    <div
      role="status"
      data-note=""
      className="pointer-events-auto absolute left-0 top-full z-40 mt-2 max-h-[60vh] w-64 max-w-[calc(100vw-2rem)] overflow-auto break-words rounded-[10px] border border-line bg-panel p-3 text-left text-sm text-ink shadow-card"
    >
      <p>{item.text}</p>
      {/* Keyed by item, so a clicked link keeps its own address when the tour moves on. The rest stays in place, so
          Next keeps its focus. */}
      {external ? (
        <a key={item.id} href={item.href} target="_blank" rel="noreferrer" className={action} onClick={onOpen}>
          {item.action}
        </a>
      ) : (
        <Link key={item.id} href={item.href} className={action} onClick={onOpen}>
          {item.action}
        </Link>
      )}
      <div className="mt-2 flex flex-wrap gap-3 text-xs">
        {next && (
          <button
            type="button"
            onClick={next.onClick}
            className="rounded-md bg-brand px-3 py-1 font-medium text-on-brand"
          >
            {next.label}
          </button>
        )}
        {onAsk && (
          <button type="button" onClick={onAsk} className="underline">
            Ask Shlomi
          </button>
        )}
        <button type="button" onClick={onSnooze} className="underline">
          Snooze
        </button>
        <button type="button" onClick={onMute} className="underline">
          Mute
        </button>
      </div>
    </div>
  );
}

/** The same mute as the header menu, for Settings. */
export function MonkeySwitch() {
  const { muted, setMuted } = useContext(MonkeyContext);
  return (
    <label className="flex min-h-10 w-fit cursor-pointer items-center gap-2 rounded-md border border-line px-3 has-checked:border-ink has-checked:bg-sunk">
      <input
        type="checkbox"
        checked={!muted}
        onChange={(e) => setMuted(!e.target.checked)}
        className="size-4 accent-ink"
      />
      <span>Shlomi is awake</span>
    </label>
  );
}
