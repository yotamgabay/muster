"use client";
/**
 * Passive listening, in the browser: the switch, the state in the top bar, the floating overlay, and the microphone.
 * The engine is mounted once in the header, so it goes on while the lead moves between pages. Whether the microphone
 * may be open is checked by mayListen() on every change, and the microphone is closed the moment it says no.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { MICROPHONE_DENIED, NO_MICROPHONE, useRecorder } from "@/app/meetings/recorder";
import { Dialog } from "@/components/dialog";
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
let starting = false;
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
  freeLock?.();
  freeLock = null;
  const s = sound;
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
  if (sound !== s || !s.queue.length) return;
  const bytes = join(s.queue.splice(0));
  let res: Response;
  try {
    res = await fetch("/api/listen", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: bytes,
    });
  } catch {
    return;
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
    try {
      const context = new AudioContext({ sampleRate: RATE });
      await context.audioWorklet.addModule("/recorder-worklet.js");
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
      // Closing the window ends the listening: no overlay, no listening.
      win.addEventListener("pagehide", () => set({ pip: null }));
      set({ pip: win, problem: "" });
    })
    .catch(() => set({ problem: "The floating window could not open, so listening stays off." }));
}

const ICON = {
  plug: "M9 2v6M15 2v6M7 8h10v4a5 5 0 0 1-10 0V8zM12 17v5",
  lock: "M7 11h10v9H7zM9 11V8a3 3 0 0 1 6 0v3",
  away: "M12 3a9 9 0 1 0 .01 0M12 7v5l3 2",
} as const;

/** The state as a dot, a word, and the reason when it is not listening. */
function Mark({ s }: { s: Listen }) {
  const reason = !s.charging ? "plug" : s.locked ? "lock" : s.idle ? "away" : null;
  const [tone, label] = s.paused
    ? ["bg-dim", "Paused"]
    : s.recording
      ? ["bg-ink", "Recording"]
      : s.running
        ? ["bg-spark", "Listening"]
        : ["bg-dim", "Not listening"];
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span aria-hidden className={`size-2.5 rounded-full ${tone}`} />
      {reason && !s.running && (
        <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 fill-none stroke-current stroke-2">
          <path d={ICON[reason]} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      <span>{label}</span>
    </span>
  );
}

/** The overlay: the state, Pause or Resume, Forget the last part, and what listening costs. */
function Overlay({ s }: { s: Listen }) {
  const button = "min-h-8 flex-1 rounded-md border border-line bg-panel text-sm hover:border-ink";
  return (
    <div className="flex h-full flex-col justify-between gap-2 bg-panel p-3 text-ink">
      <Mark s={s} />
      <div className="flex gap-2">
        <button type="button" className={button} onClick={() => setPaused(!s.paused)}>
          {s.paused ? "Resume" : "Pause"}
        </button>
        <button
          type="button"
          className={button}
          onClick={() => void fetch("/api/listen?forget=1", { method: "DELETE" })}
        >
          Forget the last part
        </button>
      </div>
      <p className="text-xs text-dim tabular-nums">
        {s.report.mb} MB · {Math.round(s.report.cpu)}%
      </p>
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
  if (!s.supported)
    return (
      <label className="inline-flex items-center gap-2 text-sm text-dim">
        <input type="checkbox" role="switch" aria-checked={false} disabled aria-label="Listening" /> Listening
      </label>
    );
  return (
    <>
      <label className="inline-flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          aria-label="Listening"
          aria-checked={s.on}
          checked={s.on}
          onChange={() => {
            if (s.on) setOn(false);
            else if (localStorage.getItem(NOTICED)) setOn(true);
            else setAsking(true);
          }}
        />
        Listening
      </label>
      {refused && <p className="text-sm text-dim">Idle detection was refused, so listening stays off.</p>}
      <Dialog open={asking} onClose={() => setAsking(false)} title="Listening">
        <p className="mb-4 text-sm">Tell the others present that Troop is listening.</p>
        <button
          type="button"
          className="h-9 rounded-md bg-ink px-4 text-sm text-panel"
          onClick={async () => {
            localStorage.setItem(NOTICED, "yes");
            setAsking(false);
            const cls = idleApi();
            const granted = cls ? (await cls.requestPermission()) === "granted" : false;
            if (granted) setOn(true);
            else setRefused(true);
          }}
        >
          OK
        </button>
      </Dialog>
    </>
  );
}

/**
 * Mounted once in the header. Holds the engine (the microphone, the battery, the idle state), and shows the state
 * while on: the Start button when on but no overlay is open, e.g. after a reload.
 */
export function Listening({ demo }: { demo: boolean }) {
  const s = useListen();
  const rec = useRecorder();
  const recording = rec.status !== "idle";

  useEffect(() => {
    set({
      supported: browserSupports(window),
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
    det.start({ threshold: 300_000, signal: ctrl.signal }).catch(() => set({ on: false }));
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
    <>
      {s.pip ? (
        createPortal(<Overlay s={s} />, s.pip.document.body)
      ) : (
        <button
          type="button"
          onClick={openOverlay}
          className="inline-flex h-8 items-center rounded-md border border-side-raised px-2.5 text-sm text-side-ink hover:bg-side-raised"
        >
          Start listening
        </button>
      )}
      {s.problem && (
        <p role="status" className="text-xs text-side-ink">
          {s.problem}
        </p>
      )}
    </>
  );
}
