"use client";
/**
 * Passive listening, in the browser: the switch, the state in the sidebar, the floating overlay, and the microphone.
 * The engine is mounted once in the sidebar, so it goes on while the lead moves between pages. Whether the microphone
 * may be open is checked by mayListen() on every change, and the microphone is closed the moment it says no.
 */
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { MICROPHONE_DENIED, NO_MICROPHONE, useRecorder } from "@/app/meetings/recorder";
import { Dialog } from "@/components/dialog";
import { useStrings } from "@/components/strings";
import { supported as browserSupports, type Gate, mayListen } from "@/lib/knowledge/gate";
import { join } from "@/lib/talk";

type Report = { mb: number; cpu: number; share: number; error: string };
type Listen = {
  supported: boolean;
  /** Turned on by the lead. Off on a fresh profile. */
  on: boolean;
  paused: boolean;
  /** The floating overlay, when it is open. */
  pip: Window | null;
  charging: boolean;
  idle: boolean;
  locked: boolean;
  /** A meeting is being recorded, so the microphone belongs to it. */
  recording: boolean;
  demo: boolean;
  /** The microphone is open and sound goes to Troop. */
  running: boolean;
  report: Report;
  problem: string;
  /** Changed to look again after a wait. */
  tick: number;
};
const FRESH: Report = { mb: 0, cpu: 0, share: 0, error: "" };
const KEY = "troop-listening";
const PAUSED = "troop-listening-paused";
const NOTICED = "troop-listening-noticed";
const RETRY_MS = 10_000;
const SEND_MS = 2_000;
const RATE = 16_000;

let state: Listen = {
  supported: false,
  on: false,
  paused: false,
  pip: null,
  charging: true,
  idle: false,
  locked: false,
  recording: false,
  demo: false,
  running: false,
  report: FRESH,
  problem: "",
  tick: 0,
};
const listeners = new Set<() => void>();
const set = (patch: Partial<Listen>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
function useListen(): Listen {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

const gateOf = (s: Listen): Gate => ({
  on: s.on,
  paused: s.paused,
  charging: s.charging,
  idle: s.idle,
  screen: s.locked ? "locked" : "unlocked",
  recording: s.recording,
  overlay: !!s.pip,
  demo: s.demo,
});

/* The microphone. One at a time; closed the moment the gate says so. */

interface Sound {
  stream: MediaStream;
  context: AudioContext;
  queue: Int16Array<ArrayBuffer>[];
  timer: ReturnType<typeof setInterval>;
}
let sound: Sound | null = null;
/** Sends still on their way. Forget waits for them, so the server has the sound before it forgets. */
const sending = new Set<Promise<Response>>();
let starting = false;
/** True from the click on Forget until the server has forgotten: nothing is sent meanwhile. */
let forgetting = false;
/** Ends the Web Lock this tab holds, so that another Troop tab may listen. */
let freeLock: (() => void) | null = null;

/** One listening tab for the whole browser: the lock is held while this tab listens. */
function claim(): Promise<boolean> {
  const locks = navigator.locks;
  if (!locks) return Promise.resolve(true);
  return new Promise((won) => {
    void locks.request("troop-listen", { ifAvailable: true }, (lock) => {
      if (!lock) return won(false);
      won(true);
      return new Promise<void>((release) => {
        freeLock = release;
      });
    });
  });
}

function stopSound() {
  const s = sound;
  // A start in progress owns the lock. It lets it go itself if the gate is still closed.
  if (!s && starting) return;
  freeLock?.();
  freeLock = null;
  if (!s) return;
  sound = null;
  clearInterval(s.timer);
  s.queue = [];
  for (const t of s.stream.getTracks()) t.stop();
  s.context.close().catch(() => {});
  fetch("/api/listen", { method: "DELETE" }).catch(() => {});
  set({ running: false, report: FRESH });
}

/**
 * Sends what was heard since the last time, as one piece. A refusal closes the microphone; a 409 (a meeting or a
 * question has the microphone) is tried again after a wait.
 */
async function push(s: Sound) {
  if (sound !== s || forgetting || !s.queue.length) return;
  const bytes = join(s.queue.splice(0));
  const pending = fetch("/api/listen", {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: bytes,
  });
  sending.add(pending);
  let res: Response;
  try {
    res = await pending;
  } catch {
    return;
  } finally {
    sending.delete(pending);
  }
  if (sound !== s) return;
  const body = (await res.json().catch(() => ({}))) as Partial<Report> & { message?: string };
  if (!res.ok) {
    stopSound();
    if (res.status === 409) setTimeout(() => set({ tick: state.tick + 1 }), RETRY_MS);
    else set({ problem: body.message ?? "Troop did not answer." });
    return;
  }
  set({ report: { mb: body.mb ?? 0, cpu: body.cpu ?? 0, share: body.share ?? 0, error: body.error ?? "" } });
  if (body.error) {
    stopSound();
    set({ problem: body.error });
  }
}

async function startSound() {
  if (sound || starting) return;
  starting = true;
  try {
    if (!(await claim())) {
      set({ problem: "Listening is on in another Troop window." });
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, autoGainControl: true } });
    } catch (e) {
      freeLock?.();
      freeLock = null;
      set({ problem: (e as Error).name === "NotFoundError" ? NO_MICROPHONE : MICROPHONE_DENIED });
      return;
    }
    // The gate may have closed while the browser was asking.
    if (!mayListen(gateOf(state))) {
      for (const t of stream.getTracks()) t.stop();
      freeLock?.();
      freeLock = null;
      return;
    }
    let context: AudioContext | null = null;
    try {
      context = new AudioContext({ sampleRate: RATE });
      await context.audioWorklet.addModule("/recorder-worklet.js");
      // The gate may have closed while the worklet loaded: then the microphone is not kept open.
      if (!mayListen(gateOf(state))) {
        for (const t of stream.getTracks()) t.stop();
        void context.close().catch(() => {});
        freeLock?.();
        freeLock = null;
        return;
      }
      const node = new AudioWorkletNode(context, "recorder", { numberOfOutputs: 0 });
      context.createMediaStreamSource(stream).connect(node);
      const queue: Int16Array<ArrayBuffer>[] = [];
      node.port.onmessage = ({ data }: MessageEvent<{ samples: Int16Array<ArrayBuffer> }>) => queue.push(data.samples);
      const s: Sound = { stream, context, queue, timer: 0 as unknown as ReturnType<typeof setInterval> };
      s.timer = setInterval(() => void push(s), SEND_MS);
      // The microphone can be unplugged or its permission revoked: then nothing more is heard.
      for (const t of stream.getTracks()) t.addEventListener("ended", stopSound);
      sound = s;
      set({ running: true, problem: "" });
    } catch {
      for (const t of stream.getTracks()) t.stop();
      void context?.close().catch(() => {});
      freeLock?.();
      freeLock = null;
      set({ problem: "The microphone could not start. Reload the page and try again." });
    }
  } finally {
    starting = false;
  }
}

/* Browser features */

type IdleDetector = EventTarget & {
  userState: "active" | "idle";
  screenState: "locked" | "unlocked";
  start(options: { threshold: number; signal?: AbortSignal }): Promise<void>;
};
type IdleDetectorClass = (new () => IdleDetector) & { requestPermission(): Promise<string> };
type Battery = EventTarget & { charging: boolean };
type PictureInPicture = { requestWindow(options: { width: number; height: number }): Promise<Window> };

const pipApi = () => (window as unknown as { documentPictureInPicture?: PictureInPicture }).documentPictureInPicture;
const idleApi = () => (window as unknown as { IdleDetector?: IdleDetectorClass }).IdleDetector;

/**
 * Opens the floating overlay. The request is the first thing the click does: the browser allows a new window only
 * in reply to a click.
 */
function openOverlay() {
  const api = pipApi();
  if (!api) return;
  api
    .requestWindow({ width: 260, height: 120 })
    .then((win) => {
      for (const node of document.querySelectorAll('link[rel="stylesheet"], style'))
        win.document.head.appendChild(node.cloneNode(true));
      win.document.documentElement.className = document.documentElement.className;
      const theme = document.documentElement.getAttribute("data-theme");
      if (theme) win.document.documentElement.setAttribute("data-theme", theme);
      win.document.documentElement.lang = document.documentElement.lang;
      win.document.documentElement.dir = document.documentElement.dir;
      // Closing the window ends the listening: no overlay, no listening.
      win.addEventListener("pagehide", () => set({ pip: null }));
      set({ pip: win, problem: "" });
    })
    .catch(() => set({ problem: "The floating window could not open." }));
}

/**
 * Forget the last part: the sound not yet sent goes first, then the worker's part and the last two minutes of notes.
 * Resolves false, with the problem shown, when the server did not forget.
 */
export async function forgetLast(): Promise<boolean> {
  forgetting = true;
  try {
    // Emptied in place: the worklet's handler pushes into this same array.
    sound?.queue.splice(0);
    await Promise.allSettled(sending);
    const res = await fetch("/api/listen?forget=1", { method: "DELETE" });
    if (res.ok) {
      set({ problem: "" });
      return true;
    }
  } catch {
    // Shown below, like any other failure.
  } finally {
    // What came in during the wait may start before the click, so all of it is dropped.
    sound?.queue.splice(0);
    forgetting = false;
  }
  set({ problem: "Could not forget. Try again." });
  return false;
}

const ICON = {
  plug: "M9 2v6M15 2v6M7 8h10v4a5 5 0 0 1-10 0V8zM12 17v5",
  lock: "M7 11h10v9H7zM9 11V8a3 3 0 0 1 6 0v3",
  away: "M12 3a9 9 0 1 0 .01 0M12 7v5l3 2",
} as const;
/** The state as a dot, a word, and the reason when it is not listening. `dark` is for the sidebar. */
function Mark({ s, dark = false }: { s: Listen; dark?: boolean }) {
  const t = useStrings();
  const reason = !s.charging ? "plug" : s.locked ? "lock" : s.idle ? "away" : null;
  const why = reason && { plug: t.listening.notCharging, lock: t.listening.locked, away: t.listening.away }[reason];
  const [tone, label] = s.paused
    ? [dark ? "bg-side-dim" : "bg-dim", t.listening.paused]
    : s.recording
      ? [dark ? "bg-side-ink" : "bg-ink", t.listening.recording]
      : s.running
        ? ["bg-spark", t.listening.listening]
        : [dark ? "bg-side-dim" : "bg-dim", t.listening.notListening];
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span aria-hidden className={`size-2.5 rounded-full ${tone}`} />
      {reason && why && !s.running && (
        <svg role="img" aria-label={why} viewBox="0 0 24 24" className="size-3.5 fill-none stroke-current stroke-2">
          <title>{why}</title>
          <path d={ICON[reason]} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      <span>{label}</span>
    </span>
  );
}

/**
 * The overlay: the state, Pause or Resume, Forget the last part, and what listening costs. While the speech model is
 * fetched, a bar shows how far that has got, in place of the numbers.
 */
function Overlay({ s }: { s: Listen }) {
  const router = useRouter();
  const t = useStrings();
  const button = "min-h-8 flex-1 rounded-md border border-line bg-panel text-sm hover:border-ink";
  const pct = Math.round(s.report.share * 100);
  return (
    <div className="flex h-full flex-col justify-between gap-2 bg-panel p-3 text-ink">
      <Mark s={s} />
      <div className="flex gap-2">
        <button type="button" className={button} onClick={() => setPaused(!s.paused)}>
          {s.paused ? t.listening.resume : t.listening.pause}
        </button>
        <button
          type="button"
          className={button}
          onClick={() => {
            void forgetLast().then((ok) => {
              if (ok) router.refresh();
            });
          }}
        >
          {t.listening.forgetLast}
        </button>
      </div>
      {s.problem && (
        <p role="status" className="text-xs text-ink">
          {s.problem}
        </p>
      )}
      {s.report.mb > 0 ? (
        <p className="text-xs text-dim tabular-nums">
          {s.report.mb} MB · {Math.round(s.report.cpu)}%
        </p>
      ) : (
        s.report.share > 0 &&
        s.report.share < 1 && (
          <div
            role="progressbar"
            aria-label={t.listening.gettingModel}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1 w-full overflow-hidden rounded-full bg-track"
          >
            <div className="h-full bg-spark" style={{ width: `${pct}%` }} />
          </div>
        )
      )}
    </div>
  );
}

function setPaused(paused: boolean) {
  localStorage.setItem(PAUSED, paused ? "yes" : "no");
  set({ paused });
}

/** Turned off: the overlay closes and the microphone goes. Turned on: only the state changes; Start is a separate click. */
function setOn(on: boolean) {
  localStorage.setItem(KEY, on ? "on" : "off");
  if (!on) state.pip?.close();
  set({ on, pip: on ? state.pip : null, problem: "" });
}

/** The switch on the Knowledge page. A disabled one explains nothing: the browser cannot do it. */
export function ListenSwitch() {
  const s = useListen();
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState(false);
  const t = useStrings();
  const name = t.listening.listening;
  if (!s.supported)
    return (
      <label className="inline-flex min-h-11 items-center gap-2 text-sm text-dim">
        <input type="checkbox" role="switch" aria-checked={false} disabled aria-label={name} /> {name}
      </label>
    );
  // Asks the browser for idle detection. Called straight from the click: the browser allows the question only then.
  // Once granted, the browser answers at once, so this is also the way on for every later turn-on.
  const turnOn = async () => {
    const cls = idleApi();
    const granted = cls ? (await cls.requestPermission()) === "granted" : false;
    setRefused(!granted);
    if (granted) setOn(true);
  };
  return (
    <>
      <label className="inline-flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          aria-label={name}
          aria-checked={s.on}
          checked={s.on}
          onChange={() => {
            if (s.on) setOn(false);
            else if (localStorage.getItem(NOTICED)) void turnOn();
            else setAsking(true);
          }}
        />
        {name}
      </label>
      {!s.on && (refused || s.problem) && (
        <p className="text-sm text-dim">
          {!s.problem || s.problem === "Allow idle detection in the browser." ? t.knowledge.allowIdle : s.problem}
        </p>
      )}
      <Dialog open={asking} onClose={() => setAsking(false)} title={name}>
        <p className="mb-4 text-sm">{t.knowledge.listenNotice}</p>
        <button
          type="button"
          className="h-11 rounded-lg bg-brand px-4 text-sm text-on-brand"
          onClick={() => {
            localStorage.setItem(NOTICED, "yes");
            setAsking(false);
            void turnOn();
          }}
        >
          {t.knowledge.ok}
        </button>
      </Dialog>
    </>
  );
}

/**
 * Mounted once in the sidebar. Holds the engine (the microphone, the battery, the idle state), and shows the state
 * while on: the Start button when on but no overlay is open, e.g. after a reload.
 */
export function Listening({ demo }: { demo: boolean }) {
  const s = useListen();
  const t = useStrings();
  const rec = useRecorder("status");
  const recording = rec.status !== "idle";

  useEffect(() => {
    set({
      supported: browserSupports(window, navigator),
      on: localStorage.getItem(KEY) === "on",
      paused: localStorage.getItem(PAUSED) === "yes",
    });
  }, []);
  useEffect(() => set({ demo }), [demo]);
  useEffect(() => set({ recording }), [recording]);

  // Charging: a computer without a battery counts as charging.
  useEffect(() => {
    const getBattery = (navigator as unknown as { getBattery?: () => Promise<Battery> }).getBattery;
    if (!state.supported || !getBattery) return;
    let bat: Battery | null = null;
    const same = () => set({ charging: bat?.charging ?? true });
    getBattery.call(navigator).then(
      (b) => {
        bat = b;
        same();
        b.addEventListener("chargingchange", same);
      },
      () => set({ charging: true }),
    );
    return () => bat?.removeEventListener("chargingchange", same);
  }, []);

  // Idle time and the lock screen, once the lead has turned listening on.
  useEffect(() => {
    const cls = idleApi();
    if (!s.on || !cls) return;
    const ctrl = new AbortController();
    const det = new cls();
    det.addEventListener(
      "change",
      () => set({ idle: det.userState !== "active", locked: det.screenState !== "unlocked" }),
      { signal: ctrl.signal },
    );
    det.start({ threshold: 300_000, signal: ctrl.signal }).catch(() => {
      // Stopped on purpose: nothing to say.
      if (ctrl.signal.aborted) return;
      setOn(false);
      set({ problem: "Allow idle detection in the browser." });
    });
    return () => ctrl.abort();
  }, [s.on]);

  // The microphone follows the gate. `tick` makes it look again after a wait.
  const allowed = mayListen(gateOf({ ...s, recording, demo }));
  // biome-ignore lint/correctness/useExhaustiveDependencies: s.tick is a signal that the wait is over, not a value read here
  useEffect(() => {
    if (allowed) void startSound();
    else stopSound();
  }, [allowed, s.tick]);
  useEffect(() => () => stopSound(), []);

  if (!s.supported || !s.on || demo) return null;
  return (
    <div className="flex flex-col items-start gap-1.5 px-2.5">
      <span className="text-side-ink">
        <Mark s={s} dark />
      </span>
      {s.pip ? (
        createPortal(<Overlay s={s} />, s.pip.document.body)
      ) : (
        <button
          type="button"
          onClick={openOverlay}
          className="inline-flex h-8 items-center rounded-md border border-side-raised px-2.5 text-sm text-side-ink hover:bg-side-raised"
        >
          {t.listening.start}
        </button>
      )}
      {s.problem && (
        <p role="status" className="text-xs text-side-ink">
          {s.problem}
        </p>
      )}
    </div>
  );
}
