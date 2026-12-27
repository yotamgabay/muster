"use client";
import { createContext, type PropsWithChildren, type ReactNode, useContext, useEffect, useRef, useState } from "react";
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

type MonkeyState = {
  muted: boolean;
  setMuted: (muted: boolean) => void;
  mood: Mood;
  setMood: (mood: Mood) => void;
  moving: boolean;
  cheer: Cheer | null;
};

/** Without a provider the monkey is awake, quiet and still, so pages render on their own. */
const MonkeyContext = createContext<MonkeyState>({
  muted: false,
  setMuted: () => {},
  mood: "idle",
  setMood: () => {},
  moving: false,
  cheer: null,
});

const writeCookie = (value: string) => {
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from some current browsers
  document.cookie = value;
};

/**
 * Holds the mute (kept in a cookie, so the server knows it on first paint), the monkey's mood and the cheer
 * for a sprint that just closed clean.
 */
export function MonkeyProvider({
  muted: initial,
  cheer = null,
  children,
}: PropsWithChildren<{ muted: boolean; cheer?: Cheer | null }>) {
  const [muted, setMutedState] = useState(initial);
  const [mood, setMood] = useState<Mood>("idle");
  const [moving, setMoving] = useState(false);
  const shown: Mood = muted ? "sleep" : mood;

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

  const setMuted = (next: boolean) => {
    setMutedState(next);
    writeCookie(monkeyCookie(next));
  };

  return (
    <MonkeyContext.Provider value={{ muted, setMuted, mood, setMood, moving, cheer }}>{children}</MonkeyContext.Provider>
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

/** The monkey at the right end of a page header. Awake, a click opens a menu with Mute; muted, a click wakes it. */
export function Monkey() {
  const { muted, setMuted, mood, setMood, moving, cheer } = useContext(MonkeyContext);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ bubble: Bubble; target: HTMLElement | null } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const cheerId = cheer?.id ?? null;
  const cheerName = cheer?.name ?? "";

  // Picks what to say when the page opens, and again when a sync brings a new cheer. Nothing is written here,
  // so running it twice (Strict Mode) picks the same thing.
  useEffect(() => {
    const target = muted ? null : document.querySelector<HTMLElement>("[data-tip]");
    const cookie = document.cookie;
    const bubble = pickBubble({
      muted,
      cheer: cheerId === null ? null : { id: cheerId, name: cheerName },
      cheered: readCheered(cookie),
      tip: target?.dataset.tip ?? null,
      seen: readSeen(cookie),
    });
    setShown(bubble ? { bubble, target: bubble.kind === "tip" ? target : null } : null);
  }, [muted, cheerId, cheerName]);

  // Showing a tip or a cheer marks it at once, so it is never shown twice. While open, the monkey points (a tip)
  // or cheers (a cheer), and the page's tip is outlined.
  useEffect(() => {
    if (!shown) return;
    const { bubble, target } = shown;
    writeCookie(
      bubble.kind === "cheer"
        ? cheeredCookie(bubble.id)
        : seenCookie([...readSeen(document.cookie), bubble.key]),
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
        aria-label={muted ? "Wake the monkey" : "Monkey helper"}
        aria-expanded={muted ? undefined : open}
        onClick={() => {
          setShown(null);
          if (muted) setMuted(false);
          else setOpen((o) => !o);
        }}
        className="block size-12 rounded-full"
      >
        <MonkeyArt mood={muted ? "sleep" : mood} moving={moving} />
      </button>
      {open && !muted && (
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
      <button
        type="button"
        onClick={onClose}
        className="mt-2 rounded-md bg-panel px-3 py-1 font-medium text-ink"
      >
        {button}
      </button>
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
