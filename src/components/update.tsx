"use client";
import { useEffect, useRef, useState } from "react";
import { Bar } from "@/app/meetings/bar";
import { useRecorder } from "@/app/meetings/recorder";
import type { Result } from "@/app/settings/actions";
import type { UpdateCheck } from "@/app/settings/check";
import { said } from "@/app/settings/said";
import { useStrings } from "@/components/strings";
import type { Failure, Progress, UpdateStatus } from "@/lib/update";
import { en } from "@/strings/en";
import { Button, Chip, labelClass, Note } from "./ui";

const SIX_HOURS = 6 * 60 * 60_000;
const POLL_MS = 1000;
/** A new version that has not answered after this long is probably stuck, and the lead is told how to start it. */
const GIVE_UP_MS = 3 * 60_000;
/** Shown when the request itself fails, for example because Troop is closed. The sidebar shows it translated. */
const REQUEST_FAILED = en.requestFailed;
const ALREADY_RUNNING = "An update is already running.";

/** Asks Troop for the newest build. A plain request, not a server action, so a save in this tab does not wait for it. Throws unless Troop answered. */
async function askUpdate(force = false): Promise<UpdateCheck> {
  const body = new FormData();
  body.set("what", "update");
  if (force) body.set("force", "on");
  const res = await fetch("/api/check", { method: "POST", body });
  if (!res.ok) throw new Error(`The update check answered ${res.status}`);
  return (await res.json()) as UpdateCheck;
}

/** What Troop says about the update now, or null when Troop did not answer. */
async function readStatus(): Promise<UpdateStatus | null> {
  try {
    const res = await fetch("/api/update", { cache: "no-store" });
    return (await res.json()) as UpdateStatus;
  } catch {
    return null;
  }
}

const MB = (bytes: number) => Math.round(bytes / 1_000_000);

/**
 * A line from the update module in the screen's language. Lines with a number or a time in them come from their
 * function; the fixed ones go through said(), and any other is shown as written.
 */
function shown(text: string, t: typeof en.update): string {
  const until = /^GitHub is limiting requests until (.+)\.$/.exec(text);
  if (until) return t.limitedUntil(until[1] ?? "");
  const proxy = /^A proxy refused the connection \((\d+)\)\.$/.exec(text);
  if (proxy) return t.proxyRefused(Number(proxy[1]));
  const answered = /^GitHub answered (\d+)\.$/.exec(text);
  if (answered) return t.answered(Number(answered[1]));
  const stopped = /^It stopped right away(?: \(code (\d+)\))?\.$/.exec(text);
  if (stopped) return t.stoppedRightAway(stopped[1] === undefined ? undefined : Number(stopped[1]));
  return said(text, t);
}

/** The bar's share and the words under it for a progress step. Unknown sizes show MB only. */
function progressOf(p: Progress | undefined, u: typeof en.update): { share: number; label: string } {
  switch (p?.step) {
    case "download": {
      if (p.received === undefined) return { share: 0.05, label: u.downloading };
      if (!p.total) return { share: 0.05, label: u.downloadingMb(MB(p.received)) };
      const ratio = Math.min(1, p.received / p.total);
      return {
        share: 0.05 + 0.8 * ratio,
        label: u.downloadingPct(Math.round(ratio * 100), MB(p.received), MB(p.total)),
      };
    }
    case "verify":
      return { share: 0.88, label: u.verifying };
    case "unpack":
      return { share: 0.94, label: u.unpacking };
    case "restart":
      return { share: 1, label: u.restarting };
    default:
      return { share: 0.02, label: u.checking };
  }
}

type Phase = "idle" | "working" | "restarting" | "late";
type Ctl = {
  start: () => Promise<void>;
  resume: (onlyRunning: boolean) => Promise<void>;
  stop: () => void;
  follow: () => void;
};

/** Who hears that an update was started on this page: each mounted Install. */
const starts = new Set<() => void>();

/**
 * The update's steps as plain functions, so the timers live outside the drawing. It polls Troop once a second while
 * an update runs, waits for the new version to answer, then reloads the page.
 */
function controller(setStatus: (s: UpdateStatus) => void, setPhase: (p: Phase) => void): Ctl {
  let timer: ReturnType<typeof setInterval> | undefined;
  let last: UpdateStatus = { running: false };
  let posting = false;
  // Counts every stop(). An answer that was asked before the last stop belongs to a round that is over, so it is ignored.
  let round = 0;

  const stop = () => {
    round++;
    clearInterval(timer);
    timer = undefined;
  };
  const show = (s: UpdateStatus) => {
    last = s;
    setStatus(s);
  };

  /** Waits for `build` to answer, or for the launcher to say it failed, then reloads either way. */
  function waitFor(build: number) {
    stop();
    setPhase("restarting");
    const until = Date.now() + GIVE_UP_MS;
    timer = setInterval(async () => {
      if (Date.now() > until) {
        stop();
        setPhase("late");
        return;
      }
      const mine = round;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        const { build: now, failed } = (await res.json()) as { build: number | null; failed: number | null };
        if (mine !== round) return;
        // Reloading either way: the page then shows the new version, or the old one with a note that the new one did not start.
        if (now === build || failed === build) {
          stop();
          location.reload();
        }
      } catch {
        // Troop is restarting; a request that fails now is no news.
      }
    }, POLL_MS);
  }

  /** Follows the update once a second while Troop says it runs, or while the start request is still pending. */
  function watch() {
    stop();
    setPhase("working");
    timer = setInterval(() => void tick(), POLL_MS);
  }

  async function tick() {
    const mine = round;
    const s = await readStatus();
    if (mine !== round) return;
    if (s === null) {
      if (posting) return; // the start request will say how it went
      const step = last.progress?.step;
      if (last.build !== undefined && (step === "unpack" || step === "restart")) {
        waitFor(last.build);
        return;
      }
      stop();
      setPhase("idle");
      show({ running: false, message: REQUEST_FAILED });
      return;
    }
    if (s.running) {
      show(s);
      if (s.progress?.step === "restart" && s.build !== undefined) waitFor(s.build);
      return;
    }
    if (posting) return;
    const known = last.build;
    stop();
    show(s);
    if (s.failure || s.message) {
      setPhase("idle");
      return;
    }
    if (known !== undefined) waitFor(known);
    else setPhase("idle");
  }

  /**
   * On mount: a running update is followed, and a failure or message from the last try is shown too, unless
   * `onlyRunning` (the sidebar), which would otherwise cover every page with the old failure.
   */
  async function resume(onlyRunning: boolean) {
    const mine = round;
    const s = await readStatus();
    if (s === null || mine !== round) return;
    if (s.running) {
      show(s);
      watch();
    } else if (!onlyRunning && (s.failure || s.message)) {
      show(s);
    }
  }

  /** Another part of this page started the update: follow it here too, unless this one already does. */
  function follow() {
    if (timer !== undefined) return;
    show({ running: true, progress: { step: "check" } });
    watch();
  }

  async function start() {
    stop();
    posting = true;
    show({ running: true, progress: { step: "check" } });
    watch();
    const mine = round;
    const sent = fetch("/api/update", { method: "POST" });
    // After the request is sent, so a status read cannot overtake the start.
    for (const heard of starts) heard();
    let result: Result & { build?: number; failure?: Failure };
    try {
      result = (await (await sent).json()) as typeof result;
    } catch {
      // Still posting while the status is read, so a tick answering in between does not stop this start.
      const s = await readStatus();
      posting = false;
      if (mine !== round) return;
      if (s?.running) {
        show(s);
        return;
      }
      stop();
      setPhase("idle");
      show({ running: false, message: REQUEST_FAILED });
      return;
    }
    posting = false;
    if (mine !== round) return;
    if (!result.ok && result.message === ALREADY_RUNNING) return; // already followed
    if (!result.ok || result.build === undefined) {
      stop();
      setPhase("idle");
      show({ running: false, ...(result.failure && { failure: result.failure }), message: result.message });
      return;
    }
    waitFor(result.build);
  }

  return { start, resume, stop, follow };
}

/** The × on the sidebar's notes: hides the note here until the next try. */
function Close({ onClose, label }: { onClose: () => void; label: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClose} className="float-end ms-2 leading-none">
      ×
    </button>
  );
}

/**
 * Starts the update, then shows each step with its bar until the new version answers and the page reloads. `tone` is
 * the text colour of the notes. `bar` is the sidebar's version: the recording hint becomes the button's title, and the
 * notes float above the button, so the sidebar keeps its place. `offer` draws the Update button; without it, only a
 * running update, a failure or a message is shown.
 */
function Install({ tone, bar = false, offer = true }: { tone: string; bar?: boolean; offer?: boolean }) {
  const recorder = useRecorder("status");
  const u = useStrings();
  const TR = u.update;
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState<UpdateStatus>({ running: false });
  const [copied, setCopied] = useState(false);
  const [selectable, setSelectable] = useState(false);
  const ctl = useRef<Ctl | null>(null);
  if (ctl.current === null) ctl.current = controller(setStatus, setPhase);
  const c = ctl.current;

  useEffect(() => {
    void c.resume(bar);
    starts.add(c.follow);
    return () => {
      starts.delete(c.follow);
      c.stop();
    };
  }, [c, bar]);

  /** Starts an update, from Update or Try again, with the copy state of the last failure cleared. */
  function begin(): Promise<void> {
    setCopied(false);
    setSelectable(false);
    return c.start();
  }

  async function copy(details: string) {
    try {
      await navigator.clipboard.writeText(details);
      setCopied(true);
    } catch {
      setSelectable(true);
    }
  }

  const working = phase === "working" || phase === "restarting";
  const recording = recorder.status !== "idle";
  const { failure } = status;
  const progress = progressOf(status.progress, TR);
  const note = bar
    ? `absolute start-0 bottom-full z-40 mb-2 w-64 break-words rounded-lg bg-side-raised px-3 py-2 text-sm ${tone}`
    : `mt-1 break-words text-sm ${tone}`;
  if (!offer && phase === "idle" && !failure && !status.message) return null;
  return (
    <div className={bar ? "relative" : undefined}>
      {(offer || phase !== "idle") && (
        <Button
          kind="primary"
          disabled={recording || phase !== "idle"}
          onClick={begin}
          className="w-full"
          title={bar && recording ? TR.finishRecording : undefined}
        >
          {working ? TR.updating : TR.install}
        </Button>
      )}
      {/* Changes every second, so it is not read out. The notes below are: in the sidebar's region, or in Settings' region around them. */}
      {working && (
        <div className={note} aria-live="off">
          <Bar
            share={phase === "restarting" ? 1 : progress.share}
            label={phase === "restarting" ? TR.restarting : progress.label}
          />
          <p>{phase === "restarting" ? TR.restarting : progress.label}</p>
        </div>
      )}
      {!bar && recording && <p className={note}>{TR.finishRecording}</p>}
      <div aria-live={bar ? "polite" : undefined}>
        {phase === "late" && <p className={note}>{TR.late}</p>}
        {phase === "idle" && failure && (
          <div className={note}>
            {bar && <Close onClose={() => setStatus({ running: false })} label={u.close} />}
            <p className="font-medium">{TR.failedWhile(TR.verb[failure.step])}</p>
            <p>{shown(failure.reason, TR)}</p>
            {failure.advice && <p>{shown(failure.advice, TR)}</p>}
            {selectable && <code className="mt-2 block select-all break-all text-xs">{failure.details}</code>}
            <div className="mt-2 flex gap-2">
              <Button onClick={() => copy(failure.details)}>{copied ? TR.copied : TR.copyDetails}</Button>
              <Button disabled={recording} onClick={begin}>
                {TR.tryAgain}
              </Button>
            </div>
          </div>
        )}
        {phase === "idle" && !failure && status.message && (
          <div className={note}>
            {bar && <Close onClose={() => setStatus({ running: false })} label={u.close} />}
            <p>{status.message === REQUEST_FAILED ? u.requestFailed : shown(status.message, TR)}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** The sidebar's quiet notice: an offer of a newer build, or a running update, failure or message. Else empty. */
export function UpdateNotice() {
  const [info, setInfo] = useState<UpdateCheck | null>(null);
  useEffect(() => {
    let alive = true;
    const look = () =>
      askUpdate().then(
        (r) => {
          if (alive) setInfo(r);
        },
        () => {},
      );
    void look();
    const every = setInterval(look, SIX_HOURS);
    return () => {
      alive = false;
      clearInterval(every);
    };
  }, []);
  const latest = info?.latest;
  const newer = info !== null && info.build !== null && latest != null && latest > info.build && latest !== info.failed;
  return (
    <div className="flex items-center text-sm empty:hidden">
      <Install tone="text-side-dim" bar offer={newer} />
    </div>
  );
}

/** Settings: the version in use, a check, and the update when there is one. */
export function UpdatePanel() {
  const [info, setInfo] = useState<UpdateCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    void askUpdate().then(setInfo, () => setProblem(REQUEST_FAILED));
  }, []);

  async function check() {
    setChecking(true);
    setProblem("");
    try {
      setInfo(await askUpdate(true));
    } catch {
      setProblem(REQUEST_FAILED);
    } finally {
      setChecking(false);
    }
  }

  const t = useStrings();
  const TR = t.update;
  const heading = <h2 className={`${labelClass} mb-3`}>{TR.title}</h2>;
  if (!info)
    return problem ? (
      <div className="mt-6 border-t border-line pt-4">
        {heading}
        <p className="text-dim">{problem === REQUEST_FAILED ? t.requestFailed : problem}</p>
        <div className="max-w-xs" aria-live="polite">
          <Install tone="text-dim" offer={false} />
        </div>
      </div>
    ) : null;
  const { build, latest, failed, error, why } = info;
  if (build === null)
    return (
      <div className="mt-6 border-t border-line pt-4">
        {heading}
        <p className="text-dim">{TR.fromSource}</p>
      </div>
    );
  const offer = !error && latest !== null && latest > build && latest !== failed;
  return (
    <div className="mt-6 border-t border-line pt-4">
      {heading}
      <p className="mb-4">{TR.version(build)}</p>
      <Button onClick={check} disabled={checking}>
        {checking ? TR.checkingNow : TR.check}
      </Button>
      <div className="mt-3 space-y-2" aria-live="polite">
        {problem && <p className="text-dim">{problem === REQUEST_FAILED ? t.requestFailed : problem}</p>}
        {error && <p className="text-dim">{shown(error, TR)}</p>}
        {failed !== null && failed !== build && (
          <div>
            {why ? (
              <Note label={TR.versionFailed(failed)}>{shown(why, TR)}</Note>
            ) : (
              <Chip>{TR.versionFailed(failed)}</Chip>
            )}
          </div>
        )}
        {offer && <p>{TR.ready(latest)}</p>}
        {!error && latest !== null && latest <= build && (
          <div>
            <Chip>{TR.latest}</Chip>
          </div>
        )}
        <div className="max-w-xs">
          <Install tone="text-dim" offer={offer} />
        </div>
      </div>
    </div>
  );
}
