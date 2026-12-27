"use client";
import { useRouter } from "next/navigation";
import { type ComponentProps, type FormEvent, type ReactNode, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import type { Result } from "./actions";

const FAILED = "Something went wrong. Reload the page and try again.";

/**
 * Runs one server action at a time. Forms use onSubmit so typed values survive a rejected save.
 * `runSync` is for the actions that wait on a server (sync, check): it is not a transition, because a pending
 * transition holds back the results of every other one in the tab.
 */
export function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [waiting, setWaiting] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [which, setWhich] = useState("");
  const run = (name: string, action: () => Promise<Result>, after?: (r: Result) => void) => {
    setWhich(name);
    setResult(null);
    start(async () => {
      let r: Result;
      try {
        r = await action();
      } catch {
        r = { ok: false, message: FAILED };
      }
      setResult(r);
      after?.(r);
    });
  };
  const runSync = async (name: string, action: () => Promise<Result>) => {
    setWhich(name);
    setResult(null);
    setWaiting(name);
    let r: Result;
    try {
      r = await action();
    } catch {
      r = { ok: false, message: FAILED };
    }
    setResult(r);
    setWaiting("");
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

/** Asks Muster to sync one service, or all connected ones. A plain request: see api/sync. */
export async function requestSync(source: "jira" | "github" | "all"): Promise<Result> {
  const res = await fetch("/api/sync", { method: "POST", body: JSON.stringify({ source }) });
  return res.json();
}

/**
 * Asks Muster to check GitHub (with the form on screen) or the saved LiteLLM server. A plain request: see api/check.
 */
export async function requestCheck(what: "github" | "llm", fields = new FormData()): Promise<Result> {
  fields.set("what", what);
  const res = await fetch("/api/check", { method: "POST", body: fields });
  return res.json();
}

export function Status({ result }: { result: Result | null }) {
  return (
    <p
      role="status"
      className={`text-sm break-words ${result ? "mt-3" : ""} ${result && !result.ok ? "font-medium text-accent" : "text-dim"}`}
    >
      {result?.message}
    </p>
  );
}

/**
 * A form with a single Save button. With `check`, the saved LiteLLM server is checked afterwards, as its own request,
 * so a server that does not answer holds up nothing.
 */
export function SaveForm({
  action,
  children,
  label = "Save",
  className = "",
  reset = false,
  check = false,
}: {
  action: (form: FormData) => Promise<Result>;
  children: ReactNode;
  label?: string;
  className?: string;
  reset?: boolean;
  check?: boolean;
}) {
  const { result, run, runSync, busy } = useAction();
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
  return (
    <form onSubmit={submit} className={className} noValidate>
      {children}
      <Button type="submit" kind="primary" disabled={busy("save") || busy("check")} className="mt-4">
        {busy("save") ? "Saving…" : busy("check") ? "Checking…" : label}
      </Button>
      <Status result={result} />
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
  return (
    <>
      <Button {...p} disabled={pending} onClick={() => run("go", action)}>
        {pending ? pendingLabel : children}
      </Button>
      {result && !result.ok && (
        <span role="alert" className="text-sm font-medium text-accent">
          {result.message}
        </span>
      )}
    </>
  );
}
