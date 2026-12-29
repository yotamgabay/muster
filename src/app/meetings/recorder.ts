"use client";
/**
 * The recorder lives outside the pages, so it goes on while the lead looks at the sprint.
 * Sound is sent to Troop every few seconds: a crash costs seconds, not the meeting.
 */
import { useSyncExternalStore } from "react";
import { addMark, startRecording, startTranscript } from "./actions";
import { NOT_ANSWERING, NOT_SAVED } from "./shared";

const RATE = 16_000;
const PIECE = 4_000_000;
/** The peak from which a piece counts as sound on the timeline. */
const HEARD = 0.01;

type Line = { at: number; text: string };
type Block = { from: number; to: number };

export interface RecorderState {
  /** 0 when nothing is being recorded. */
  id: number;
  status: "idle" | "starting" | "on" | "paused" | "saving";
  seconds: number;
  /** How much of it Troop has written to disk, in seconds. Only for showing. */
  saved: number;
  /** 0 to 1. */
  level: number;
  /** The last words Troop made out. null when it is not listening along. */
  words: string[] | null;
  problem: string;
  /** The utterances finished so far, and the one still being said. */
  lines: Line[];
  now: string;
  /** When there was sound, in seconds. */
  blocks: Block[];
  /** The moments the lead marked, in seconds. */
  marks: number[];
}
const IDLE: RecorderState = {
  id: 0,
  status: "idle",
  seconds: 0,
  saved: 0,
  level: 0,
  words: null,
  problem: "",
  lines: [],
  now: "",
  blocks: [],
  marks: [],
};
let state = IDLE;
const listeners = new Set<() => void>();
/** The words as one text, so that a new list with the same words is no change. null stays apart from []. */
const wordsText = (words: string[] | null) => (words ? words.join(" ") : null);
const set = (patch: Partial<RecorderState>) => {
  const next = { ...state, ...patch };
  const moved = (Object.keys(patch) as (keyof RecorderState)[]).some((k) =>
    k === "words" ? wordsText(state.words) !== wordsText(next.words) : state[k] !== next[k],
  );
  if (!moved) return;
  state = next;
  for (const l of listeners) l();
};

/**
 * A view of the state for the pages that show only some of it. It hands out the same object until one of the values
 * `pick` returns has changed, so a page that shows only the id or the status is not redrawn for each meter step.
 */
function viewOf(pick: (s: RecorderState) => unknown[]): () => RecorderState {
  let last = IDLE;
  return () => {
    const before = pick(last);
    const now = pick(state);
    if (before.some((v, i) => v !== now[i])) last = state;
    return last;
  };
}
const views = {
  id: viewOf((s) => [s.id]),
  status: viewOf((s) => [s.id, s.status]),
  badge: viewOf((s) => [s.id, s.status, s.problem, Math.floor(s.seconds)]),
};
/** Without a name the whole state; with one, only what that view shows. */
export function useRecorder(what?: "id" | "status" | "badge"): RecorderState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    what ? views[what] : () => state,
    () => IDLE,
  );
}

/** The two ways the browser can refuse the microphone. Shared with talking to Shlomi. */
export const NO_MICROPHONE = "No microphone was found.";
export const ALLOW_IDLE = "Allow idle detection in the browser.";
export const MICROPHONE_DENIED =
  "Troop may not use the microphone. Allow it in your computer’s privacy settings, or open http://127.0.0.1:4747 in a browser and allow it there.";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The meeting was deleted, or is as long as it may be. Sending again would not help. */
class Refused extends Error {}
/**
 * Resolves with the last words said, when Troop writes them down as the meeting goes. `quiet` tells Troop not to.
 * `askPower` asks Troop whether the computer is on battery; the answer comes back as `onBattery`.
 */
async function send(
  id: number,
  at: number,
  bytes: Blob | Int16Array<ArrayBuffer>,
  quiet = false,
  askPower = false,
  /** How many finished lines the page has already. */
  after = 0,
): Promise<{ words: string[] | null; now: string; lines: Line[]; onBattery: boolean }> {
  const res = await fetch(`/api/sound/${id}?at=${at}${quiet ? "&quiet=1" : ""}${after ? `&after=${after}` : ""}`, {
    method: "POST",
    body: bytes,
    headers: askPower ? { "x-ask-power": "1" } : undefined,
  });
  if (res.ok) {
    const heard = res.status === 204 ? null : ((await res.json()) as { words: string[]; now?: string; lines?: Line[] });
    return {
      words: heard?.words ?? null,
      now: heard?.now ?? "",
      lines: heard?.lines ?? [],
      onBattery: res.headers.get("x-on-battery") === "1",
    };
  }
  if (res.status === 404 || res.status === 413) throw new Refused();
  throw new Error(`Troop answered ${res.status}`);
}

/** The computer's battery, when the browser tells it. Without one, or when the browser refuses, it counts as charging. */
type Battery = EventTarget & { charging: boolean };
async function batteryOf(): Promise<Battery | null> {
  const get = (navigator as unknown as { getBattery?: () => Promise<Battery> }).getBattery;
  try {
    return (await get?.call(navigator)) ?? null;
  } catch {
    return null;
  }
}

interface Session {
  id: number;
  people: number;
  stream: MediaStream;
  context: AudioContext;
  node: AudioWorkletNode;
  waiting: Int16Array<ArrayBuffer>[];
  sent: number;
  sending: Promise<void> | null;
  timer?: ReturnType<typeof setInterval>;
  lock: WakeLockSentinel | null;
  /** Set while stop() waits for the worklet to hand over its part-filled block. */
  handed: (() => void) | null;
  /** Samples heard so far, counted even while the page is hidden. */
  heard: number;
  /** The loudest peak since the meter was last shown. */
  peak: number;
  /** The value of `heard` when the meter was last shown. */
  shown: number;
  /** Seconds and words Troop has answered with; they are shown only while the page is shown. */
  saved: number;
  words: string[] | null;
  lines: Line[];
  now: string;
  /** Kept here, not on a page, so they survive looking elsewhere. */
  blocks: Block[];
  marks: number[];
  battery: Battery | null;
  charging: boolean;
  /** Hidden or on battery: sends are slower, Troop writes no captions, and the words are not shown. */
  quiet: boolean;
  view(): void;
  power(): void;
}
let session: Session | null = null;

/** Sends every two seconds with the page shown on mains; every five seconds when it is hidden or on battery. */
function pace(s: Session) {
  const quiet = document.hidden || !s.charging;
  if (s.timer !== undefined && quiet === s.quiet) return;
  s.quiet = quiet;
  clearInterval(s.timer);
  s.timer = setInterval(() => flush(s), quiet ? 5000 : 2000);
}

/** Sends what is waiting. Whatever fails to arrive stays in the queue for the next time. */
function flush(s: Session): Promise<void> {
  s.sending ??= (async () => {
    try {
      while (s.waiting.length) {
        const count = Math.min(s.waiting.length, 400);
        const body = new Blob(s.waiting.slice(0, count));
        const answer = await send(s.id, s.sent, body, s.quiet, s.battery === null, s.lines.length);
        s.waiting.splice(0, count);
        s.sent += body.size;
        // Without the browser's battery, Troop says whether the computer is on battery, before the words are shown.
        // Not after stop() has cleared the timer: pace would start a new one.
        if (s.battery === null && state.status !== "saving") {
          s.charging = !answer.onBattery;
          pace(s);
        }
        s.saved = s.sent / 2 / RATE;
        s.words = answer.words;
        s.now = answer.now;
        if (answer.lines.length) s.lines = [...s.lines, ...answer.lines];
        // Hidden, nothing is shown: the page is redrawn when it is shown again.
        if (!document.hidden)
          set({ saved: s.saved, words: s.charging ? s.words : null, lines: s.lines, now: s.charging ? s.now : "" });
      }
      // A mark that was not saved stays said: sound arriving does not mean it is there.
      if (state.problem && state.problem !== NOT_SAVED) set({ problem: "" });
    } catch (e) {
      if (e instanceof Refused) {
        s.waiting.length = 0;
        setTimeout(stop);
        return;
      }
      set({ problem: NOT_ANSWERING });
    }
  })().finally(() => {
    s.sending = null;
  });
  return s.sending;
}

const warn = (e: BeforeUnloadEvent) => e.preventDefault();
/** Keeps the computer from falling asleep. Browsers drop it whenever the page is hidden. */
async function stayAwake() {
  if (session && !document.hidden)
    session.lock = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
}

export interface About {
  title: string;
  day: string;
  kind: string;
  /** The team member a 1:1 is with. The server checks it again. */
  withId?: number | null;
}
/** Resolves with the new meeting's id, or with what went wrong. */
export async function record(about: About, people: number): Promise<number | string> {
  if (state.status !== "idle") return "Another meeting is being recorded.";
  set({ ...IDLE, status: "starting" });
  let stream: MediaStream;
  try {
    // The browser's clean-up is made for one person close by; it swallows people across the table.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
    });
  } catch (e) {
    set(IDLE);
    return (e as Error).name === "NotFoundError" ? NO_MICROPHONE : MICROPHONE_DENIED;
  }
  // Bigger audio buffers mean fewer wake-ups; the samples are the same.
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "playback" });
  const giveUp = (message: string) => {
    for (const t of stream.getTracks()) t.stop();
    void context.close();
    set(IDLE);
    return message;
  };
  try {
    await context.audioWorklet.addModule("/recorder-worklet.js");
    const made = await startRecording(about, people, true);
    if (!made.ok || !made.id) return giveUp(made.message);
    const node = new AudioWorkletNode(context, "recorder", { numberOfOutputs: 0 });
    context.createMediaStreamSource(stream).connect(node);
    const battery = await batteryOf();
    const s: Session = {
      id: made.id,
      people,
      stream,
      context,
      node,
      waiting: [],
      sent: 0,
      sending: null,
      lock: null,
      handed: null,
      heard: 0,
      peak: 0,
      shown: 0,
      saved: 0,
      words: null,
      lines: [],
      now: "",
      blocks: [],
      marks: [],
      battery,
      charging: battery?.charging ?? true,
      quiet: false,
      // Hidden or on battery, the page stops asking for words and seconds; they are shown again when it is shown.
      view() {
        pace(s);
        if (document.hidden) return;
        set({
          seconds: s.heard / RATE,
          saved: s.saved,
          words: s.charging ? s.words : null,
          lines: s.lines,
          now: s.charging ? s.now : "",
          blocks: s.blocks,
        });
        s.shown = s.heard;
        s.peak = 0;
      },
      power() {
        s.charging = battery?.charging ?? true;
        if (!s.charging) set({ words: null, now: "" });
        pace(s);
      },
    };
    pace(s);
    session = s;
    node.port.onmessage = ({
      data,
    }: MessageEvent<{ samples: Int16Array<ArrayBuffer>; peak: number; last?: boolean }>) => {
      // An empty block cannot be sent: Troop answers it with 400.
      if (data.samples.length > 0) {
        s.waiting.push(data.samples);
        s.heard += data.samples.length;
        s.peak = Math.max(s.peak, data.peak);
        if (data.peak >= HEARD) {
          const from = (s.heard - data.samples.length) / RATE;
          const last = s.blocks.at(-1);
          // Less than a second of quiet is the same stretch of sound.
          s.blocks =
            last && from - last.to < 1
              ? [...s.blocks.slice(0, -1), { from: last.from, to: s.heard / RATE }]
              : [...s.blocks, { from, to: s.heard / RATE }];
        }
        // The meter and the timer are shown at most twice a second, and not at all while the page is hidden.
        if (!document.hidden && s.heard - s.shown >= RATE / 2) {
          set({ seconds: s.heard / RATE, level: s.peak, blocks: s.blocks });
          s.shown = s.heard;
          s.peak = 0;
        }
      }
      if (data.last) s.handed?.();
    };
    stream.getAudioTracks()[0]?.addEventListener("ended", () => {
      void stop().then(() => set({ problem: "The microphone was disconnected, so the recording ended." }));
    });
    addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", stayAwake);
    document.addEventListener("visibilitychange", s.view);
    battery?.addEventListener("chargingchange", s.power);
    void stayAwake();
    set({ id: made.id, status: "on" });
    return made.id;
  } catch {
    return giveUp("The recording could not start. Reload the page and try again.");
  }
}

export async function pause(on: boolean) {
  if (!session) return;
  // Go on must not show the peak of the sound from before the pause.
  session.peak = 0;
  await (on ? session.context.suspend() : session.context.resume());
  set({ status: on ? "paused" : "on", level: 0 });
}

/** Marks this moment of the meeting. It is shown at once, and taken back if Troop does not keep it. */
export async function mark(): Promise<void> {
  const s = session;
  if (!s || state.status === "saving") return;
  const at = s.heard / RATE;
  if (s.marks.includes(at)) return;
  s.marks = [...s.marks, at];
  set({ marks: s.marks });
  const r = await addMark(s.id, at).catch(() => null);
  if (!r?.ok) s.marks = s.marks.filter((m) => m !== at);
  // Stopped meanwhile: there is no screen left to tell.
  if (session !== s) return;
  if (!r?.ok) set({ marks: s.marks, problem: NOT_SAVED });
  else if (state.problem === NOT_SAVED) set({ problem: "" });
}

/** Asks the worklet for the block it has part-filled. Gives up after a second, so Finish cannot hang. */
async function handOver(s: Session): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const answered = new Promise<void>((done) => {
    s.handed = done;
    s.node.port.postMessage("hand over");
  });
  const cutOff = new Promise<void>((done) => {
    timer = setTimeout(done, 1000);
  });
  await Promise.race([answered, cutOff]);
  clearTimeout(timer);
  s.handed = null;
}

/** Ends the recording, waits until all of it is saved, and starts the transcript. */
export async function stop(): Promise<void> {
  const s = session;
  if (!s || state.status === "saving") return;
  set({ status: "saving", level: 0 });
  await handOver(s);
  clearInterval(s.timer);
  for (const t of s.stream.getTracks()) t.stop();
  void s.context.close();
  void s.lock?.release();
  document.removeEventListener("visibilitychange", stayAwake);
  document.removeEventListener("visibilitychange", s.view);
  s.battery?.removeEventListener("chargingchange", s.power);
  // Never gives up by itself: the rest of the meeting exists only here.
  for (await flush(s); s.waiting.length; await flush(s)) await wait(2000);
  removeEventListener("beforeunload", warn);
  await startTranscript(s.id, s.people).catch(() => null); // the meeting's page offers it again
  session = null;
  set(IDLE);
}

/** Turns any recording the browser can play into the sound Troop works with, and sends it. */
export async function sendFile(
  file: File,
  about: About,
  people: number,
  onShare: (share: number) => void,
): Promise<number | string> {
  let sound: AudioBuffer;
  try {
    sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    return "The browser could not open that recording. Try it as MP3, M4A or WAV.";
  }
  const made = await startRecording(about, people);
  if (!made.ok || !made.id) return made.message;
  const channels = Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i));
  for (let at = 0; at < sound.length; at += PIECE / 2) {
    const piece = new Int16Array(Math.min(PIECE / 2, sound.length - at));
    for (let i = 0; i < piece.length; i++) {
      let sum = 0;
      for (const c of channels) sum += c[at + i] ?? 0;
      piece[i] = Math.max(-1, Math.min(1, sum / channels.length)) * 32767;
    }
    await send(made.id, at * 2, piece);
    onShare((at + piece.length) / sound.length);
  }
  await startTranscript(made.id, people);
  return made.id;
}
