"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, type PropsWithChildren, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useRecorder } from "@/app/meetings/recorder";
import { toDay } from "@/lib/dates";
import {
  dismiss,
  EMPTY_MEMORY,
  HEADS_UP_EVERY_MS,
  HEADS_UP_KEY,
  type HeadsUp,
  later,
  type Memory,
  note,
  pickHeadsUp,
  readMemory,
} from "@/lib/headsup";
import {
  type Bubble,
  type Cheer,
  cheeredCookie,
  MONKEY_SVG,
  MOVE_MS,
  type Mood,
  monkeyCookie,
  pickBubble,
  readCheered,
  readMuted,
  readSeen,
  seenCookie,
  startMoving,
  TIPS,
} from "@/lib/monkey";
import { SAMPLE_HREF } from "@/lib/sample-link";

type MonkeyState = {
  muted: boolean;
  setMuted: (muted: boolean) => void;
  mood: Mood;
  setMood: (mood: Mood) => void;
  moving: boolean;
  cheer: Cheer | null;
  /** The one heads-up to show now; null when muted, while recording, or when there is none. */
  headsUp: HeadsUp | null;
  /** Whether a meeting is being recorded, here or in another tab. */
  recording: boolean;
  onLater: (id: string) => void;
  onDismiss: (id: string) => void;
};

/** Without a provider the monkey is awake, quiet and still, so pages render on their own. */
const MonkeyContext = createContext<MonkeyState>({
  muted: false,
  setMuted: () => {},
  mood: "idle",
  setMood: () => {},
  moving: false,
  cheer: null,
  headsUp: null,
  recording: false,
  onLater: () => {},
  onDismiss: () => {},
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
 * Holds the mute (kept in a cookie, so the server knows it on first paint), the monkey's mood, the cheer
 * for a sprint that just closed clean, and the one heads-up to show.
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
  const headsUp = muted || recording ? null : pickHeadsUp(items, memory, toDay(new Date()), path);
  const shown: Mood = muted ? "sleep" : mood !== "idle" ? mood : headsUp ? "alert" : "idle";

  // Starts moving only when what is shown changes, so nothing moves on load or on page change.
  const shownRef = useRef(shown);
  useEffect(() => {
    if (shownRef.current === shown) return;
    shownRef.current = shown;
    return startMoving(document, setMoving, MOVE_MS);
  }, [shown]);

  // Renews the cookies of a muted monkey and of the tips and cheers already seen, and picks up a mute or wake
  // made in another tab.
  useEffect(() => {
    if (initial) writeCookie(monkeyCookie(true));
    const seen = readSeen(document.cookie);
    if (seen.length) writeCookie(seenCookie(seen));
    const cheered = readCheered(document.cookie);
    if (cheered !== null) writeCookie(cheeredCookie(cheered));
    const onVisible = () => {
      if (!document.hidden) setMutedState(readMuted(document.cookie));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [initial]);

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
          // Another tab may have shown, put off or dismissed something since.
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

  const onLater = (id: string) => change(memoryNow, setMemory, (m) => later(m, id, toDay(new Date())));
  const onDismiss = (id: string) => change(memoryNow, setMemory, (m) => dismiss(m, id));

  return (
    <MonkeyContext.Provider
      value={{ muted, setMuted, mood: shown, setMood, moving, cheer, headsUp, recording, onLater, onDismiss }}
    >
      {children}
    </MonkeyContext.Provider>
  );
}

/** The drawing alone. Its class names drive the animations in globals.css. */
export function MonkeyArt({ mood, moving }: { mood: Mood; moving: boolean }) {
  return (
    <span
      aria-hidden
      className={`monkey ${mood}${moving ? " moving" : ""}`}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: the drawing is a constant string, never user input
      dangerouslySetInnerHTML={{ __html: MONKEY_SVG }}
    />
  );
}

/**
 * The monkey at the right end of a page header. Awake with a heads-up, a click opens its bubble; awake without one, a
 * click opens a menu with Mute; muted, a click wakes it.
 */
export function Monkey() {
  const { muted, setMuted, mood, setMood, moving, cheer, headsUp, recording, onLater, onDismiss } =
    useContext(MonkeyContext);
  const [open, setOpen] = useState(false);
  // The id of the heads-up whose bubble is open. A new item never matches, so it never opens by itself.
  const [heads, setHeads] = useState<string | null>(null);
  const [shown, setShown] = useState<{ bubble: Bubble; target: HTMLElement | null } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const cheerId = cheer?.id ?? null;
  const cheerName = cheer?.name ?? "";

  // Picks what to say when the page opens, and again when a sync brings a new cheer. Nothing is written here,
  // so running it twice (Strict Mode) picks the same thing. Nothing is picked while recording, so none is marked seen.
  useEffect(() => {
    const quiet = muted || recording;
    const target = quiet ? null : document.querySelector<HTMLElement>("[data-tip]");
    const cookie = document.cookie;
    const bubble = pickBubble({
      muted: quiet,
      cheer: cheerId === null ? null : { id: cheerId, name: cheerName },
      cheered: readCheered(cookie),
      tip: target?.dataset.tip ?? null,
      seen: readSeen(cookie),
    });
    setShown(bubble ? { bubble, target: bubble.kind === "tip" ? target : null } : null);
  }, [muted, recording, cheerId, cheerName]);

  // Showing a tip or a cheer marks it at once, so it is never shown twice. While open, the monkey points (a tip)
  // or cheers (a cheer), and the page's tip is outlined.
  useEffect(() => {
    if (!shown) return;
    const { bubble, target } = shown;
    writeCookie(
      bubble.kind === "cheer" ? cheeredCookie(bubble.id) : seenCookie([...readSeen(document.cookie), bubble.key]),
    );
    setMood(bubble.kind === "cheer" ? "party" : "point");
    target?.setAttribute("data-tip-on", "");
    return () => {
      setMood("idle");
      target?.removeAttribute("data-tip-on");
    };
  }, [shown, setMood]);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShown(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shown]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  // The heads-up bubble closes on Escape or on a click outside; the badge stays.
  const bubbleOpen = heads !== null && headsUp !== null && heads === headsUp.id;
  // Forgets the open bubble once its item goes away, so it never opens again by itself.
  const headsUpId = headsUp?.id ?? null;
  useEffect(() => {
    setHeads((h) => (h === headsUpId ? h : null));
  }, [headsUpId]);
  useEffect(() => {
    if (!bubbleOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHeads(null);
    };
    const onPointer = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setHeads(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [bubbleOpen]);

  const mute = () => {
    setOpen(false);
    setMuted(true);
    button.current?.focus();
  };

  const bubble = shown && !open ? shown.bubble : null;

  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-label={muted ? "Wake the monkey" : headsUp ? "Monkey helper, 1 heads-up" : "Monkey helper"}
        aria-expanded={muted ? undefined : headsUp ? bubbleOpen : open}
        onClick={() => {
          setShown(null);
          if (muted) setMuted(false);
          else if (headsUp) setHeads((h) => (h === headsUp.id ? null : headsUp.id));
          else setOpen((o) => !o);
        }}
        className="block size-12 rounded-full"
      >
        <MonkeyArt mood={muted ? "sleep" : mood} moving={moving} />
      </button>
      {open && !muted && !headsUp && (
        <div className="absolute right-0 top-full z-20 mt-1 whitespace-nowrap rounded-md border border-line bg-panel p-1 shadow-sm">
          <button type="button" onClick={mute} className="rounded px-3 py-2 text-left text-sm hover:bg-sunk">
            Mute the monkey
          </button>
        </div>
      )}
      {bubble?.kind === "tip" && (
        <MonkeyBubble text={TIPS[bubble.key]} button="Got it" onClose={() => setShown(null)} />
      )}
      {bubble?.kind === "cheer" && (
        <MonkeyBubble
          text={
            <>
              <bdi>{bubble.name}</bdi> closed with nothing left over! 🍌
            </>
          }
          button="Nice"
          onClose={() => setShown(null)}
        />
      )}
      {bubbleOpen && headsUp && (
        <HeadsUpBubble
          item={headsUp}
          onLater={() => {
            setHeads(null);
            onLater(headsUp.id);
          }}
          onDismiss={() => {
            setHeads(null);
            onDismiss(headsUp.id);
          }}
          onMute={() => {
            setHeads(null);
            setMuted(true);
          }}
        />
      )}
    </div>
  );
}

/** A short note from the monkey. It does not take focus; its button or Escape closes it. */
export function MonkeyBubble({ text, button, onClose }: { text: ReactNode; button: string; onClose: () => void }) {
  return (
    <div
      role="status"
      className="absolute right-0 top-full z-20 w-64 max-w-[calc(100vw-2rem)] rounded-[10px] bg-ink text-panel p-3 text-sm"
    >
      <p>{text}</p>
      <button type="button" onClick={onClose} className="mt-2 rounded-md bg-panel px-3 py-1 font-medium text-ink">
        {button}
      </button>
    </div>
  );
}

/**
 * A heads-up: its text, one button that goes to the thing, and small text controls. Following the link counts as
 * Later. Outside links open in a new tab; the sample dialog link is local to the page.
 */
export function HeadsUpBubble({
  item,
  onLater,
  onDismiss,
  onMute,
}: {
  item: HeadsUp;
  onLater: () => void;
  onDismiss: () => void;
  onMute: () => void;
}) {
  const action = "mt-2 inline-block rounded-md bg-panel px-3 py-1 font-medium text-ink";
  const external = /^https?:\/\//.test(item.href) || item.href === SAMPLE_HREF;
  return (
    <div
      role="status"
      className="absolute right-0 top-full z-20 w-64 max-w-[calc(100vw-2rem)] rounded-[10px] bg-ink text-panel p-3 text-sm"
    >
      <p>{item.text}</p>
      {external ? (
        <a href={item.href} target="_blank" rel="noreferrer" className={action} onClick={onLater}>
          {item.action}
        </a>
      ) : (
        <Link href={item.href} className={action} onClick={onLater}>
          {item.action}
        </Link>
      )}
      <div className="mt-2 flex gap-3 text-xs">
        <button type="button" onClick={onLater} className="underline">
          Later
        </button>
        <button type="button" onClick={onDismiss} className="underline">
          Dismiss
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
      <span>Monkey helper awake</span>
    </label>
  );
}
