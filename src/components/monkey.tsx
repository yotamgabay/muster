"use client";
import { createContext, type PropsWithChildren, useContext, useEffect, useRef, useState } from "react";
import { MONKEY_SVG, MOVE_MS, type Mood, monkeyCookie, readMuted, startMoving } from "@/lib/monkey";

type MonkeyState = {
  muted: boolean;
  setMuted: (muted: boolean) => void;
  mood: Mood;
  setMood: (mood: Mood) => void;
  moving: boolean;
};

/** Without a provider the monkey is awake, quiet and still, so pages render on their own. */
const MonkeyContext = createContext<MonkeyState>({
  muted: false,
  setMuted: () => {},
  mood: "idle",
  setMood: () => {},
  moving: false,
});

/** Holds the mute (kept in a cookie, so the server knows it on first paint) and the monkey's mood. */
export function MonkeyProvider({ muted: initial, children }: PropsWithChildren<{ muted: boolean }>) {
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

  // Renews the cookie of a muted monkey, and picks up a mute or wake made in another tab.
  useEffect(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from some current browsers
    if (initial) document.cookie = monkeyCookie(true);
    const onVisible = () => {
      if (!document.hidden) setMutedState(readMuted(document.cookie));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [initial]);

  const setMuted = (next: boolean) => {
    setMutedState(next);
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from some current browsers
    document.cookie = monkeyCookie(next);
  };

  return <MonkeyContext.Provider value={{ muted, setMuted, mood, setMood, moving }}>{children}</MonkeyContext.Provider>;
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
  const { muted, setMuted, mood, moving } = useContext(MonkeyContext);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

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

  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-label={muted ? "Wake the monkey" : "Monkey helper"}
        aria-expanded={muted ? undefined : open}
        onClick={() => (muted ? setMuted(false) : setOpen((o) => !o))}
        className="grid size-12 place-items-center rounded-full"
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
