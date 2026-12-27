"use client";
/**
 * The recorder lives outside the pages, so it goes on while the lead looks at the sprint.
 * Sound is sent to Muster every few seconds: a crash costs seconds, not the meeting.
 */
import { useSyncExternalStore } from "react";
import { startRecording, startTranscript } from "./actions";

const RATE = 16_000;
const PIECE = 4_000_000;

export interface RecorderState {
  /** 0 when nothing is being recorded. */
  id: number;
  status: "idle" | "starting" | "on" | "paused" | "saving";
  seconds: number;
  /** How much of it Muster has written to disk, in seconds. Only for showing. */
  saved: number;
  /** 0 to 1. */
  level: number;
  /** The last words Muster made out. null when it is not listening along. */
  words: string[] | null;
  problem: string;
}
const IDLE: RecorderState = { id: 0, status: "idle", seconds: 0, saved: 0, level: 0, words: null, problem: "" };
let state = IDLE;
const listeners = new Set<() => void>();
const set = (patch: Partial<RecorderState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
export function useRecorder(): RecorderState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => IDLE,
  );
}

/** The two ways the browser can refuse the microphone. Shared with talking to Shlomi. */
export const NO_MICROPHONE = "No microphone was found.";
export const MICROPHONE_DENIED =
  "Muster may not use the microphone. Allow it in the browser’s address bar, then try again.";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The meeting was deleted, or is as long as it may be. Sending again would not help. */
class Refused extends Error {}
/** Resolves with the last words said, when Muster writes them down as the meeting goes. */
async function send(id: number, at: number, bytes: Blob | Int16Array<ArrayBuffer>): Promise<string[] | null> {
  const res = await fetch(`/api/sound/${id}?at=${at}`, { method: "POST", body: bytes });
  if (res.ok) return res.status === 204 ? null : ((await res.json()) as { words: string[] }).words;
  if (res.status === 404 || res.status === 413) throw new Refused();
  throw new Error(`Muster answered ${res.status}`);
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
  timer: ReturnType<typeof setInterval>;
  lock: WakeLockSentinel | null;
  /** Set while stop() waits for the worklet to hand over its part-filled block. */
  handed: (() => void) | null;
}
let session: Session | null = null;

/** Sends what is waiting. Whatever fails to arrive stays in the queue for the next time. */
function flush(s: Session): Promise<void> {
  s.sending ??= (async () => {
    try {
      while (s.waiting.length) {
        const count = Math.min(s.waiting.length, 400);
        const body = new Blob(s.waiting.slice(0, count));
        const words = await send(s.id, s.sent, body);
        s.waiting.splice(0, count);
        s.sent += body.size;
        set({ saved: s.sent / 2 / RATE, words });
      }
      if (state.problem) set({ problem: "" });
    } catch (e) {
      if (e instanceof Refused) {
        s.waiting.length = 0;
        setTimeout(stop);
        return;
      }
      set({ problem: "Muster does not answer. Still recording; it is saved once Muster is back." });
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
  const context = new AudioContext({ sampleRate: RATE });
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
    const s: Session = {
      id: made.id,
      people,
      stream,
      context,
      node,
      waiting: [],
      sent: 0,
      sending: null,
      // Every second, so that the words on screen keep up with the talk.
      timer: setInterval(() => flush(s), 1000),
      lock: null,
      handed: null,
    };
    session = s;
    let heard = 0;
    node.port.onmessage = ({
      data,
    }: MessageEvent<{ samples: Int16Array<ArrayBuffer>; peak: number; last?: boolean }>) => {
      // An empty block cannot be sent: Muster answers it with 400.
      if (data.samples.length > 0) {
        s.waiting.push(data.samples);
        heard += data.samples.length;
        set({ seconds: heard / RATE, level: data.peak });
      }
      if (data.last) s.handed?.();
    };
    stream.getAudioTracks()[0]?.addEventListener("ended", () => {
      void stop().then(() => set({ problem: "The microphone was disconnected, so the recording ended." }));
    });
    addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", stayAwake);
    void stayAwake();
    set({ id: made.id, status: "on" });
    return made.id;
  } catch {
    return giveUp("The recording could not start. Reload the page and try again.");
  }
}

export async function pause(on: boolean) {
  if (!session) return;
  await (on ? session.context.suspend() : session.context.resume());
  set({ status: on ? "paused" : "on", level: 0 });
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
  // Never gives up by itself: the rest of the meeting exists only here.
  for (await flush(s); s.waiting.length; await flush(s)) await wait(2000);
  removeEventListener("beforeunload", warn);
  await startTranscript(s.id, s.people).catch(() => null); // the meeting's page offers it again
  session = null;
  set(IDLE);
}

/** Turns any recording the browser can play into the sound Muster works with, and sends it. */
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
