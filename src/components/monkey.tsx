"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from "react";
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
  flightFrames,
  landingTop,
  type Mood,
  monkeyCookie,
  NAP_MS,
  nextNap,
  type PageHit,
  poseFor,
  POSES,
  readCheered,
  readMuted,
  tiltFor,
} from "@/lib/monkey";
import { SAMPLE_HREF } from "@/lib/sample-link";

type MonkeyState = {
  muted: boolean;
  setMuted: (muted: boolean) => void;
  mood: Mood;
  setMood: (mood: Mood) => void;
  moving: boolean;
  /** The one heads-up to show now; null when muted, while recording, or when there is none. */
  headsUp: HeadsUp | null;
  /** Up to three open items for a tour; empty when muted or while recording. */
  tour: HeadsUp[];
  /** Whether a meeting is being recorded, here or in another tab. */
  recording: boolean;
  onSnooze: (item: HeadsUp) => void;
};

/** The mute, the tour and whether a meeting is being recorded, for the Ask Shlomi panel. */
export function useShlomi(): {
  muted: boolean;
  setMuted: (muted: boolean) => void;
  tour: HeadsUp[];
  recording: boolean;
  moving: boolean;
} {
  const { muted, setMuted, tour, recording, moving } = useContext(MonkeyContext);
  return { muted, setMuted, tour, recording, moving };
}

/** Without a provider the monkey is awake, quiet and still, so pages render on their own. */
const MonkeyContext = createContext<MonkeyState>({
  muted: false,
  setMuted: () => {},
  mood: "idle",
  setMood: () => {},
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
 * Holds the mute (kept in a cookie, so the server knows it on first paint), the monkey's mood, whether he moves,
 * the heads-ups and the tour. A clean sprint gets a wordless party, once.
 */
export function MonkeyProvider({
  muted: initial,
  cheer = null,
  children,
}: PropsWithChildren<{ muted: boolean; cheer?: Cheer | null }>) {
  const [muted, setMutedState] = useState(initial);
  const [mood, setMood] = useState<Mood>("idle");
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
  const shown: Mood = muted ? "sleep" : mood !== "idle" ? mood : headsUp ? "alert" : "idle";
  const cheerId = cheer?.id ?? null;

  // He moves while the page is shown, and rests while it is hidden.
  useEffect(() => {
    const sync = () => setMoving(!document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  // Renews the mute cookie of a muted monkey and the cheered sprint, and picks up a mute or wake made in another tab.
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
    setMood("party");
    window.setTimeout(() => setMood((m) => (m === "party" ? "idle" : m)), CHEER_PARTY_MS);
  }, [cheerId, muted]);

  // Asks for the heads-ups on load, on each page change, when the tab is shown again, and every few minutes while
  // it is visible. A failed request keeps what was there before.
  useEffect(() => {
    let live = true;
    const load = () => {
      if (document.hidden) return;
      fetch(`/api/headsup?page=${encodeURIComponent(path)}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ recording?: unknown; items?: unknown }>) : null))
        .then((data) => {
          if (!live || !data || !Array.isArray(data.items)) return;
          // Another tab may have shown or snoozed something since.
          const stored = readStored(memoryNow.current);
          memoryNow.current = stored;
          setMemory(stored);
          setItems(data.items as HeadsUp[]);
          setServerRecording(data.recording === true);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, HEADS_UP_EVERY_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [path]);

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
    <MonkeyContext.Provider
      value={{ muted, setMuted, mood: shown, setMood, moving, headsUp, tour, recording, onSnooze }}
    >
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
 * The monkey at the bottom right of the page, floating over the page. Unprompted he only moves and shows '!'.
 * A click talks: the heads-up. With nothing to say, a click opens Ask Shlomi. Muted, a click wakes him.
 * On a wide screen he flies to the item he talks about and points at it, and goes home when done.
 */
export function Monkey() {
  const { muted, setMuted, mood, setMood, moving, headsUp, tour, recording, onSnooze } = useContext(MonkeyContext);
  const path = usePathname() ?? "";
  const quiet = muted || recording;
  const headsUpId = headsUp?.id ?? null;
  const [talk, setTalk] = useState<Talk | null>(null);
  const [below, setBelow] = useState(false);
  const [nap, setNap] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const lean = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const flight = useRef<Animation | null>(null);
  const tilt = useRef<Animation | null>(null);
  // True while he is away from home, so that he only flies home when he has left it.
  const away = useRef(false);
  const current: HeadsUp | null =
    talk === null ? null : talk.kind === "heads" ? talk.item : (talk.items[talk.at] ?? null);
  const aimHref = current?.href ?? null;
  const aimName = current?.ref ?? "";

  // Flies him level with the target, or home when there is none. Wide screens only. Reduced motion sets him in
  // place, with no lean. `instant` is for scroll and resize, so it follows without restarting the flight.
  const flyTo = useCallback((target: PageHit | null, instant = false) => {
    const el = wrap.current;
    if (!el || !window.matchMedia("(min-width: 1024px)").matches) return;
    if (target === null && !away.current) return;
    away.current = target !== null;
    // Where he is now, also in the middle of a flight.
    const was = el.getBoundingClientRect().top;
    flight.current?.cancel();
    tilt.current?.cancel();
    flight.current = null;
    tilt.current = null;
    // Measured with no transform, so `home` is where he rests.
    el.style.transform = "";
    const home = el.getBoundingClientRect().top;
    const fromDy = was - home;
    const top = target ? landingTop(target.getBoundingClientRect(), window.innerHeight, el.offsetHeight) : home;
    const toDy = top - home;
    setBelow(top < 240);
    if (instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.style.transform = toDy === 0 ? "" : `translateY(${toDy}px)`;
      return;
    }
    flight.current = el.animate(flightFrames(fromDy, toDy), {
      duration: 1300,
      easing: "cubic-bezier(.45,.05,.25,1)",
      fill: "forwards",
    });
    tilt.current =
      lean.current?.animate(
        [
          { transform: "rotate(0deg)" },
          { transform: `rotate(${toDy < fromDy ? -12 : 12}deg)` },
          { transform: "rotate(0deg)" },
        ],
        { duration: 1300, easing: "ease-in-out" },
      ) ?? null;
  }, []);

  // Finds what the bubble talks about on the page, scrolls to it if it is off screen, and points at it. Not found:
  // he talks from home. The outline and the point end with the bubble or the page.
  useEffect(() => {
    const main = wrap.current?.closest("main") ?? null;
    const el = main && aimHref !== null ? findTarget(main, { href: aimHref, ref: aimName }) : null;
    if (!el) {
      flyTo(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: "center" });
    el.setAttribute("data-tip-on", "");
    setMood("point");
    // A scroll during the flight waits for it to land, then he settles on the target; otherwise he follows at once.
    const onMove = () => {
      if (flight.current?.playState !== "running") flyTo(el, true);
    };
    flyTo(el);
    if (flight.current) flight.current.onfinish = onMove;
    document.addEventListener("scroll", onMove, { capture: true, passive: true });
    window.addEventListener("resize", onMove);
    return () => {
      el.removeAttribute("data-tip-on");
      document.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
      setMood("idle");
    };
  }, [aimHref, aimName, flyTo, setMood]);

  // The footer's "Show me around" starts the tour here, where the bubble lives.
  useEffect(() => {
    const start = () => {
      if (tour.length > 0) setTalk({ kind: "tour", items: tour, at: 0 });
    };
    window.addEventListener(TOUR_EVENT, start);
    return () => window.removeEventListener(TOUR_EVENT, start);
  }, [tour]);

  // A new page closes whatever he was saying. A bubble also closes when its item goes, or when he is quiet.
  const pagePath = useRef(path);
  useEffect(() => {
    if (pagePath.current === path) return;
    pagePath.current = path;
    // The bubble is still on the page here, so focus inside it can be moved before it goes.
    if (wrap.current?.contains(document.activeElement)) button.current?.focus();
    setTalk(null);
  }, [path]);
  useEffect(() => {
    if (talk === null || !(quiet || (talk.kind === "heads" && talk.item.id !== headsUpId))) return;
    // The bubble is still on the page here, so focus inside it can be moved before it goes.
    if (wrap.current?.contains(document.activeElement)) button.current?.focus();
    setTalk(null);
  }, [talk, quiet, headsUpId]);

  // Now and then, while idle, awake and shown, he naps for a few seconds. Only the picture changes. Nothing runs hidden.
  const idle = mood === "idle" && !muted && moving;
  useEffect(() => {
    if (!idle) return;
    let next: ReturnType<typeof setTimeout> | undefined;
    let end: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      next = setTimeout(() => {
        setNap(true);
        end = setTimeout(() => {
          setNap(false);
          schedule();
        }, NAP_MS);
      }, nextNap(Math.random));
    };
    schedule();
    return () => {
      clearTimeout(next);
      clearTimeout(end);
      setNap(false);
    };
  }, [idle]);

  // Escape closes a bubble and the focus goes back to him. A click outside closes it too.
  useEffect(() => {
    if (talk === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setTalk(null);
      button.current?.focus();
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
  }, [talk]);

  // Muted, a click wakes him. Talking, a click closes the bubble. With a heads-up, it shows; otherwise Ask Shlomi.
  const onButton = () => {
    if (muted) {
      setTalk(null);
      setMuted(false);
    } else if (talk !== null) setTalk(null);
    else if (headsUp) setTalk({ kind: "heads", item: headsUp });
    else window.dispatchEvent(new Event(ASK_EVENT));
  };

  const mute = () => {
    setTalk(null);
    setMuted(true);
    button.current?.focus();
  };

  const ask = () => {
    setTalk(null);
    button.current?.focus();
    window.dispatchEvent(new Event(ASK_EVENT));
  };

  // Snooze, or following the link, leaves the item quiet. In a tour he moves on to the next one.
  const leave = (item: HeadsUp) => {
    onSnooze(item);
    if (talk?.kind === "tour") {
      const rest = talk.items.filter((x) => x.id !== item.id);
      setTalk(rest.length > 0 ? { kind: "tour", items: rest, at: Math.min(talk.at, rest.length - 1) } : null);
    } else setTalk(null);
    button.current?.focus();
  };

  const next = () => {
    if (talk?.kind !== "tour") return;
    if (talk.at >= talk.items.length - 1) {
      setTalk(null);
      button.current?.focus();
    } else setTalk({ ...talk, at: talk.at + 1 });
  };

  // Talking shows the talking picture. A nap shows the sleeping one; the label and the click stay as awake.
  const art: Mood = muted ? "sleep" : talk !== null ? "talking" : nap && mood === "idle" ? "sleep" : mood;

  return (
    <div ref={wrap} data-shlomi="" className="pointer-events-none fixed bottom-2 right-[29px] z-20 origin-bottom">
      <button
        ref={button}
        type="button"
        aria-label={muted ? "Wake Shlomi" : headsUp ? "Shlomi, 1 heads-up" : "Shlomi"}
        aria-expanded={muted ? undefined : talk !== null}
        onClick={onButton}
        className="pointer-events-none block h-[128px] w-[110px] rounded-full"
      >
        <span ref={lean} className="monkey-lean block size-full">
          <MonkeyArt mood={art} moving={moving} />
        </span>
      </button>
      {talk !== null && current !== null && (
        <HeadsUpBubble
          item={current}
          below={below}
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
      )}
    </div>
  );
}

/**
 * One item and what to do about it: its text, one button that goes to the thing, Snooze and Mute, and Next in a
 * tour. Following the link counts as a snooze. Outside links open in a new tab; the sample dialog link is local.
 */
export function HeadsUpBubble({
  item,
  below = false,
  next,
  onOpen,
  onSnooze,
  onMute,
  onAsk,
}: {
  item: HeadsUp;
  below?: boolean;
  next?: { label: string; onClick: () => void };
  onOpen: () => void;
  onSnooze: () => void;
  onMute: () => void;
  /** Opens Ask Shlomi from a heads-up. Left out in a tour. */
  onAsk?: () => void;
}) {
  const action = "mt-2 inline-block rounded-md bg-panel px-3 py-1 font-medium text-ink";
  const external = /^https?:\/\//.test(item.href) || item.href === SAMPLE_HREF;
  return (
    <div
      role="status"
      className={`pointer-events-auto absolute left-1/2 z-20 max-h-[60vh] w-[152px] -translate-x-1/2 overflow-auto break-words rounded-[10px] bg-ink text-panel p-3 text-sm ${below ? "top-full mt-2" : "bottom-full mb-2"}`}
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
          <button type="button" onClick={next.onClick} className="rounded-md bg-panel px-3 py-1 font-medium text-ink">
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
