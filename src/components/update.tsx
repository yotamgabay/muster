"use client";
import { useEffect, useRef, useState } from "react";
import { useRecorder } from "@/app/meetings/recorder";
import type { Result } from "@/app/settings/actions";
import type { UpdateCheck } from "@/app/settings/check";
import { Button, Panel } from "./ui";

const SIX_HOURS = 6 * 60 * 60_000;
const POLL_MS = 1000;
/** A new version that has not answered after this long is probably stuck, and the lead is told how to start it. */
const GIVE_UP_MS = 3 * 60_000;
/** Shown when the request itself fails, for example because Muster is closed. */
const REQUEST_FAILED = "That did not work. Is Muster still running? Reload the page and try again.";

/** Asks Muster for the newest build. A plain request, not a server action, so a save in this tab does not wait for it. Throws unless Muster answered. */
async function askUpdate(force = false): Promise<UpdateCheck> {
  const body = new FormData();
  body.set("what", "update");
  if (force) body.set("force", "on");
  const res = await fetch("/api/check", { method: "POST", body });
  if (!res.ok) throw new Error(`The update check answered ${res.status}`);
  return (await res.json()) as UpdateCheck;
}

/**
 * Starts the update, then waits for the new version to answer and reloads the page. `tone` is the text colour of the notes.
 * `bar` is the top bar's version: the recording hint becomes the button's title, and the notes float below the button
 * so the bar keeps its height.
 */
function Install({ tone, bar = false }: { tone: string; bar?: boolean }) {
  const recorder = useRecorder();
  const [phase, setPhase] = useState<"idle" | "working" | "restarting" | "late">("idle");
  const [problem, setProblem] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => clearInterval(timer.current ?? undefined), []);

  async function start() {
    setPhase("working");
    setProblem("");
    let result: Result & { build?: number };
    try {
      result = await (await fetch("/api/update", { method: "POST" })).json();
    } catch {
      setPhase("idle");
      setProblem(REQUEST_FAILED);
      return;
    }
    if (!result.ok || result.build === undefined) {
      setPhase("idle");
      setProblem(result.message);
      return;
    }
    // The build that was installed, which can be newer than the one that was offered when the page loaded.
    const target = result.build;
    setPhase("restarting");
    const until = Date.now() + GIVE_UP_MS;
    timer.current = setInterval(async () => {
      if (Date.now() > until) {
        clearInterval(timer.current ?? undefined);
        setPhase("late");
        return;
      }
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        const { build, failed } = (await res.json()) as { build: number | null; failed: number | null };
        // Reloading either way: the page then shows the new version, or the old one with a note that the new one did not start.
        if (build === target || failed === target) {
          clearInterval(timer.current ?? undefined);
          location.reload();
        }
      } catch {
        // Muster is restarting; a request that fails now is no news.
      }
    }, POLL_MS);
  }

  const busy = phase === "working" || phase === "restarting";
  const recording = recorder.status !== "idle";
  const note = bar
    ? `absolute right-0 top-full z-40 mt-2 w-64 rounded-lg bg-side-raised px-3 py-2 text-sm ${tone}`
    : `mt-1 text-sm ${tone}`;
  return (
    <div className={bar ? "relative" : undefined}>
      <Button
        kind="primary"
        disabled={recording || phase !== "idle"}
        onClick={start}
        className="w-full"
        title={bar && recording ? "Finish the recording first." : undefined}
      >
        {phase === "working" ? "Updating…" : "Update"}
      </Button>
      {!bar && recording && <p className={note}>Finish the recording first.</p>}
      {phase === "restarting" && <p className={note}>Restarting…</p>}
      {phase === "late" && <p className={note}>Muster is taking long to start. Run the start file again.</p>}
      {!busy && problem && <p className={note}>{problem}</p>}
    </div>
  );
}

/** The top bar's quiet notice. Shows nothing unless a newer build is out and it has not just failed to start. */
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
  if (!info || info.build === null || latest == null || latest <= info.build || latest === info.failed) return null;
  return (
    <div className="flex items-center text-sm">
      <Install tone="text-side-dim" bar />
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

  if (!info)
    return problem ? (
      <Panel title="Updates" className="mt-6">
        <p className="text-dim">{problem}</p>
      </Panel>
    ) : null;
  const { build, latest, failed, error } = info;
  if (build === null)
    return (
      <Panel title="Updates" className="mt-6">
        <p className="text-dim">Running from source. Updates are for an installed Muster.</p>
      </Panel>
    );
  return (
    <Panel title="Updates" className="mt-6">
      <p className="mb-4">Version {build}</p>
      <Button onClick={check} disabled={checking}>
        {checking ? "Checking…" : "Check for updates"}
      </Button>
      <div className="mt-3 space-y-2" aria-live="polite">
        {problem && <p className="text-dim">{problem}</p>}
        {error && <p className="text-dim">{error}</p>}
        {failed !== null && failed !== build && (
          <p className="text-dim">
            Version {failed} did not start, so you are still on {build}.
          </p>
        )}
        {!error && latest !== null && latest > build && latest !== failed && (
          <>
            <p>Version {latest} is ready.</p>
            <div className="max-w-xs">
              <Install tone="text-dim" />
            </div>
          </>
        )}
        {!error && latest !== null && latest <= build && <p className="text-dim">You have the latest version.</p>}
      </div>
    </Panel>
  );
}
