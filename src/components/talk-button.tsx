"use client";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { MonkeyArt } from "@/components/monkey";
import { useStrings } from "@/components/strings";
import type { Mood } from "@/lib/monkey";
import { join, MAX_SECONDS } from "@/lib/talk";
import type { en } from "@/strings/en";

/** The speech model listens at this rate. */
const RATE = 16_000;
/** Released sooner than this, a talk is too short to hear. */
const TOO_SHORT_MS = 300;
/** The recorder sends in pieces of 250 ms, so the last one is still on its way when the button is let go. */
const TAIL_MS = 300;

/** One press of the button, from the press until its sound is sent or dropped. */
interface Hold {
  pressed: number;
  /** The microphone is open, so sound comes in. */
  ready: boolean;
  /** Dropped: nothing more is kept or sent. */
  gone: boolean;
  pieces: Int16Array<ArrayBuffer>[];
  stream?: MediaStream;
  context?: AudioContext;
  timer?: ReturnType<typeof setTimeout>;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Stops the microphone, closes its context and drops the sound. */
function cancel(h: Hold) {
  h.gone = true;
  clearTimeout(h.timer);
  for (const t of h.stream?.getTracks() ?? []) t.stop();
  h.context?.close().catch(() => {});
  h.pieces = [];
}

/** Opens the microphone for one press. Resolves with the reason it failed, or null. */
async function open(h: Hold, t: typeof en.ask): Promise<string | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, autoGainControl: true } });
  } catch (e) {
    return (e as Error).name === "NotFoundError" ? t.noMicrophone : t.microphoneDenied;
  }
  // Let go while the browser was asking: the microphone is not wanted after all.
  if (h.gone) {
    for (const t of stream.getTracks()) t.stop();
    return null;
  }
  h.stream = stream;
  try {
    const context = new AudioContext({ sampleRate: RATE });
    h.context = context;
    await context.audioWorklet.addModule("/recorder-worklet.js");
    if (h.gone) {
      cancel(h);
      return null;
    }
    const node = new AudioWorkletNode(context, "recorder", { numberOfOutputs: 0 });
    context.createMediaStreamSource(stream).connect(node);
    node.port.onmessage = ({ data }: MessageEvent<{ samples: Int16Array<ArrayBuffer> }>) => {
      if (!h.gone) h.pieces.push(data.samples);
    };
    h.ready = true;
    return null;
  } catch {
    // start() drops the press when this is returned, so the message stays on screen.
    return t.notStarted;
  }
}

/**
 * Hold to talk, beside Ask Shlomi's box. While the button is held the microphone listens; on release the words are
 * heard on this computer and put in the box. Nothing is saved, and Shlomi listens with his hand by his ear.
 */
export function TalkButton({
  recording,
  onText,
  mood = "idle",
  moving = false,
  children,
  className = "",
  bare = false,
}: {
  recording: boolean;
  onText: (text: string) => void;
  /** No picture: the Ask screen has its own Shlomi. */
  bare?: boolean;
  /** Shlomi's picture beside the button. */
  mood?: Mood;
  moving?: boolean;
  /** The text box the microphone sits in, at its right edge. */
  children?: ReactNode;
  /** Extra classes for the row, e.g. space for something at its right. */
  className?: string;
}) {
  const t = useStrings().ask;
  const [held, setHeld] = useState(false);
  const [status, setStatus] = useState("");
  const hold = useRef<Hold | null>(null);
  // Set from the release until the words are back: presses meanwhile are ignored.
  const writing = useRef(false);
  const sending = useRef<AbortController | null>(null);

  // Leaving the panel ends a press and drops a talk still on its way.
  useEffect(
    () => () => {
      if (hold.current) cancel(hold.current);
      hold.current = null;
      sending.current?.abort();
    },
    [],
  );

  const send = async (ctrl: AbortController, sound: Int16Array<ArrayBuffer>) => {
    try {
      const res = await fetch("/api/talk", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: sound,
        signal: ctrl.signal,
      });
      const body = (await res.json().catch(() => ({}))) as { text?: string; message?: string };
      if (!res.ok) setStatus(body.message ?? t.noAnswer);
      else if (!body.text) setStatus(t.noSpeech);
      else {
        setStatus("");
        onText(body.text);
      }
    } catch {
      if (!ctrl.signal.aborted) setStatus(t.noAnswer);
    } finally {
      if (sending.current === ctrl) sending.current = null;
      writing.current = false;
    }
  };

  const finish = () => {
    const h = hold.current;
    if (!h) return;
    hold.current = null;
    setHeld(false);
    // Let go before the microphone was ready: nothing was said, so nothing is sent.
    if (!h.ready) {
      cancel(h);
      setStatus(t.holdWhile);
      return;
    }
    if (Date.now() - h.pressed < TOO_SHORT_MS) {
      cancel(h);
      setStatus(t.holdWhile);
      return;
    }
    const ctrl = new AbortController();
    sending.current = ctrl;
    writing.current = true;
    setStatus(t.writing);
    void (async () => {
      await wait(TAIL_MS);
      const sound = join(h.pieces);
      cancel(h);
      if (!ctrl.signal.aborted) await send(ctrl, sound);
    })();
  };

  const start = () => {
    if (recording || writing.current || hold.current) return;
    const h: Hold = { pressed: Date.now(), ready: false, gone: false, pieces: [] };
    hold.current = h;
    setHeld(true);
    setStatus(t.listening);
    void open(h, t).then((problem) => {
      // Let go meanwhile: finish() has dropped it already.
      if (h.gone) return;
      if (problem) {
        cancel(h);
        if (hold.current === h) hold.current = null;
        setHeld(false);
        setStatus(problem);
        return;
      }
      // Speech stops by itself at the limit.
      h.timer = setTimeout(finish, MAX_SECONDS * 1000);
    });
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    if (!e.repeat) start();
  };
  const onKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    finish();
  };

  return (
    <div className={`flex flex-wrap items-center gap-3 ${className}`}>
      {!bare && (
        <span className="block h-[52px] w-[50px] shrink-0">
          <MonkeyArt mood={held ? "listening" : mood} moving={held || moving} />
        </span>
      )}
      <div className="relative min-w-0 flex-1 basis-64">
        {children}
        <button
          type="button"
          aria-label={t.holdToTalk}
          title={t.holdToTalk}
          disabled={recording}
          onPointerDown={onPointerDown}
          onPointerUp={finish}
          onPointerCancel={finish}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onBlur={finish}
          onContextMenu={(e) => e.preventDefault()}
          className="absolute end-1.5 top-1/2 grid size-9 -translate-y-1/2 touch-none select-none place-items-center rounded-md text-ink hover:bg-sunk disabled:text-dim"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-4 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
        </button>
      </div>
      {recording && (
        <span data-talk-rec className="text-sm text-dim">
          {t.whileRecording}
        </span>
      )}
      <p role="status" className="w-full text-sm text-dim">
        {status}
      </p>
    </div>
  );
}
