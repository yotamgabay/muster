"use client";
import { useEffect, useRef, useState } from "react";
import { Bar } from "@/app/meetings/bar";
import { useRecorder } from "@/app/meetings/recorder";
import type { Result } from "@/app/settings/actions";
import type { UpdateCheck } from "@/app/settings/check";
import type { Failure, Progress, Step, UpdateStatus } from "@/lib/update";
import { Button, Chip, labelClass, Note } from "./ui";

const SIX_HOURS = 6 * 60 * 60_000;
const POLL_MS = 1000;
/** A new version that has not answered after this long is probably stuck, and the lead is told how to start it. */
const GIVE_UP_MS = 3 * 60_000;
/** Shown when the request itself fails, for example because Troop is closed. */
const REQUEST_FAILED = "That did not work. Is Troop still running? Reload the page and try again.";
const ALREADY_RUNNING = "An update is already running.";
const VERB: Record<Step, string> = {
  check: "checking",
  download: "downloading",
  verify: "verifying",
  unpack: "unpacking",
  restart: "restarting",
};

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

/** The bar's share and the words under it for a progress step. Unknown sizes show MB only. */
function progressOf(p: Progress | undefined): { share: number; label: string } {
  switch (p?.step) {
    case "download": {
      if (p.received === undefined) return { share: 0.05, label: "Downloading" };
      if (!p.total) return { share: 0.05, label: `Downloading · ${MB(p.received)} MB` };
      const ratio = Math.min(1, p.received / p.total);
      return {
        share: 0.05 + 0.8 * ratio,
        label: `Downloading ${Math.round(ratio * 100)}% · ${MB(p.received)} of ${MB(p.total)} MB`,
      };
    }
    case "verify":
      return { share: 0.88, label: "Verifying" };
    case "unpack":
      return { share: 0.94, label: "Unpacking" };
    case "restart":
      return { share: 1, label: "Restarting" };
    default:
      return { share: 0.02, label: "Checking" };
  }
}

type Phase = "idle" | "working" | "restarting" | "late";
type Ctl = {
  start: () => Promise<void>;
  resume: (onlyRunning: boolean) => Promise<void>;
  stop: () => void;
  follow: () => void;
};

/** Who hears that an update was started on this page: each mounted Install, and the top bar's notice. */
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
   * `onlyRunning` (the top bar), which would otherwise cover every page with the old failure.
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

/** The × on the top bar's notes: hides the note here until the next try. */
function Close({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" aria-label="Close" onClick={onClose} className="float-right ml-2 leading-none">
      ×
    </button>
  );
}

/**
 * Starts the update, then shows each step with its bar until the new version answers and the page reloads. `tone` is
 * the text colour of the notes. `bar` is the top bar's version: the recording hint becomes the button's title, and the
 * notes float below the button so the bar keeps its height. `offer` draws the Update button; without it, only a
 * running update, a failure or a message is shown.
 */
function Install({ tone, bar = false, offer = true }: { tone: string; bar?: boolean; offer?: boolean }) {
  const recorder = useRecorder("status");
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
  const progress = progressOf(status.progress);
  const note = bar
    ? `absolute right-0 top-full z-40 mt-2 w-64 break-words rounded-lg bg-side-raised px-3 py-2 text-sm ${tone}`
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
          title={bar && recording ? "Finish the recording first." : undefined}
        >
          {working ? "Updating…" : "Update"}
        </Button>
      )}
      {/* Changes every second, so it is not read out. The notes below are: in the top bar's region, or in Settings' region around them. */}
      {working && (
        <div className={note} aria-live="off">
          <Bar
            share={phase === "restarting" ? 1 : progress.share}
            label={phase === "restarting" ? "Restarting" : progress.label}
          />
          <p>{phase === "restarting" ? "Restarting" : progress.label}</p>
        </div>
      )}
      {!bar && recording && <p className={note}>Finish the recording first.</p>}
      <div aria-live={bar ? "polite" : undefined}>
        {phase === "late" && <p className={note}>Troop is taking long to start. Run the start file again.</p>}
        {phase === "idle" && failure && (
          <div className={note}>
            {bar && <Close onClose={() => setStatus({ running: false })} />}
            <p className="font-medium">Failed while {VERB[failure.step]}</p>
            <p>{failure.reason}</p>
            {failure.advice && <p>{failure.advice}</p>}
            {selectable && <code className="mt-2 block select-all break-all text-xs">{failure.details}</code>}
            <div className="mt-2 flex gap-2">
              <Button onClick={() => copy(failure.details)}>{copied ? "Copied" : "Copy details"}</Button>
              <Button disabled={recording} onClick={begin}>
                Try again
              </Button>
            </div>
          </div>
        )}
        {phase === "idle" && !failure && status.message && (
          <div className={note}>
            {bar && <Close onClose={() => setStatus({ running: false })} />}
            <p>{status.message}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** The top bar's quiet notice. Shows nothing unless a newer build is out, or an update was started on this page. */
export function UpdateNotice() {
  const [info, setInfo] = useState<UpdateCheck | null>(null);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const heard = () => setStarted(true);
    starts.add(heard);
    return () => {
      starts.delete(heard);
    };
  }, []);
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
  if (!newer && !started) return null;
  return (
    <div className="flex items-center text-sm">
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

  const heading = <h2 className={`${labelClass} mb-3`}>Updates</h2>;
  if (!info)
    return problem ? (
      <div className="mt-6 border-t border-line pt-4">
        {heading}
        <p className="text-dim">{problem}</p>
        <div className="max-w-xs">
          <Install tone="text-dim" offer={false} />
        </div>
      </div>
    ) : null;
  const { build, latest, failed, error, why } = info;
  if (build === null)
    return (
      <div className="mt-6 border-t border-line pt-4">
        {heading}
        <p className="text-dim">Running from source</p>
      </div>
    );
  const offer = !error && latest !== null && latest > build && latest !== failed;
  return (
    <div className="mt-6 border-t border-line pt-4">
      {heading}
      <p className="mb-4">Version {build}</p>
      <Button onClick={check} disabled={checking}>
        {checking ? "Checking…" : "Check for updates"}
      </Button>
      <div className="mt-3 space-y-2" aria-live="polite">
        {problem && <p className="text-dim">{problem}</p>}
        {error && <p className="text-dim">{error}</p>}
        {failed !== null && failed !== build && (
          <div>
            {why ? <Note label={`Version ${failed} failed`}>{why}</Note> : <Chip>{`Version ${failed} failed`}</Chip>}
          </div>
        )}
        {offer && <p>Version {latest} is ready.</p>}
        {!error && latest !== null && latest <= build && (
          <div>
            <Chip>Latest</Chip>
          </div>
        )}
        <div className="max-w-xs">
          <Install tone="text-dim" offer={offer} />
        </div>
      </div>
    </div>
  );
}
