"use client";
import { useRouter } from "next/navigation";
import { type ComponentProps, type FormEvent, type ReactNode, useRef, useState, useTransition } from "react";
import { Explain } from "@/components/explain";
import { useStrings } from "@/components/strings";
import { Button } from "@/components/ui";
import type { Result } from "./actions";
import { said } from "./said";

/**
 * Runs one server action at a time. Forms use onSubmit so typed values survive a rejected save.
 * `runSync` is for the actions that wait on a server (sync, check): it is not a transition, because a pending
 * transition holds back the results of every other one in the tab.
 */
export function useAction() {
  const router = useRouter();
  const failed = useStrings().settings.failedAction;
  const [pending, start] = useTransition();
  const [waiting, setWaiting] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [which, setWhich] = useState("");
  // Each action takes a number. Only the newest may show its answer, so an old check that answers late changes nothing.
  const latest = useRef(0);
  const run = (name: string, action: () => Promise<Result>, after?: (r: Result) => void) => {
    const mine = ++latest.current;
    setWhich(name);
    setResult(null);
    setWaiting("");
    start(async () => {
      let r: Result;
      try {
        r = await action();
      } catch {
        r = { ok: false, message: failed };
      }
      if (mine === latest.current) setResult(r);
      after?.(r);
    });
  };
  const runSync = async (name: string, action: () => Promise<Result>, onShown?: (r: Result) => void) => {
    const mine = ++latest.current;
    setWhich(name);
    setResult(null);
    setWaiting(name);
    let r: Result;
    try {
      r = await action();
    } catch {
      r = { ok: false, message: failed };
    }
    if (mine === latest.current) {
      setResult(r);
      setWaiting("");
      onShown?.(r);
    }
    // The times on Today and the data behind them changed.
    router.refresh();
    return r;
  };
  return {
    pending,
    syncing: waiting === "sync",
    waiting: waiting !== "",
    result,
    run,
    runSync,
    busy: (name: string) => waiting === name || (pending && which === name),
  };
}

/** Asks Troop to sync one service, or all connected ones. A plain request: see api/sync. */
export async function requestSync(source: "jira" | "github" | "all"): Promise<Result> {
  const res = await fetch("/api/sync", { method: "POST", body: JSON.stringify({ source }) });
  return res.json();
}

/**
 * Asks Troop to check GitHub (with the form on screen) or the saved LiteLLM server. A plain request: see api/check.
 */
export async function requestCheck(what: "github" | "llm" | "llm-model", fields = new FormData()): Promise<Result> {
  fields.set("what", what);
  const res = await fetch("/api/check", { method: "POST", body: fields });
  return res.json();
}

export function Status({ result }: { result: Result | null }) {
  const t = useStrings().settings;
  return (
    <div
      role="status"
      dir="auto"
      className={`text-sm break-words ${result ? "mt-3" : ""} ${result && !result.ok ? "font-medium text-accent" : "text-dim"}`}
    >
      {result && <Explain text={said(result.message, t)} />}
    </div>
  );
}

/**
 * A form with a single Save button. With `check`, the saved LiteLLM server is checked afterwards, as its own request,
 * so a server that does not answer holds up nothing.
 */
export function SaveForm({
  action,
  children,
  label,
  className = "",
  reset = false,
  check = false,
  inline = false,
}: {
  action: (form: FormData) => Promise<Result>;
  children: ReactNode;
  label?: string;
  className?: string;
  reset?: boolean;
  check?: boolean;
  /** Children, then the button, share one row: two equal columns and the button. */
  inline?: boolean;
}) {
  const { result, run, runSync, busy } = useAction();
  const t = useStrings().settings;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const after = (r: Result) => {
      if (r.ok && reset) form.reset();
      // A stored key is not kept on screen, so a later save cannot send it to another address.
      if (r.saved) {
        const secret = form.elements.namedItem("token") as HTMLInputElement | null;
        if (secret) secret.value = "";
      }
    };
    if (!check) {
      run("save", () => action(data), after);
      return;
    }
    const saveAndCheck = async () => {
      const saved = await runSync("save", () => action(data));
      after(saved);
      if (saved.saved) await runSync("check", () => requestCheck("llm"));
    };
    void saveAndCheck();
  };
  const status = <Status result={busy("check") ? { ok: true, message: t.checkingServer } : result} />;
  return (
    <form
      onSubmit={submit}
      className={`${inline ? "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-x-2 " : ""}${className}`}
      noValidate
    >
      {children}
      <Button type="submit" kind="primary" disabled={busy("save")} className={inline ? undefined : "mt-4"}>
        {busy("save") ? t.saving : (label ?? t.save)}
      </Button>
      {inline ? <div className="col-span-full">{status}</div> : status}
    </form>
  );
}

export function ActionButton({
  action,
  children,
  pendingLabel,
  ...p
}: ComponentProps<typeof Button> & { action: () => Promise<Result>; pendingLabel: string }) {
  const { pending, result, run } = useAction();
  const t = useStrings().settings;
  return (
    <>
      <Button {...p} disabled={pending} onClick={() => run("go", action)}>
        {pending ? pendingLabel : children}
      </Button>
      {result && !result.ok && (
        <span role="alert" className="text-sm font-medium text-accent">
          {said(result.message, t)}
        </span>
      )}
    </>
  );
}
