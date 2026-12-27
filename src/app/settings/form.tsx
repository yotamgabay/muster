"use client";
import { useRouter } from "next/navigation";
import { type ComponentProps, type FormEvent, type ReactNode, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import type { Result } from "./actions";

const FAILED = "Something went wrong. Reload the page and try again.";

/**
 * Runs one server action at a time. Forms use onSubmit so typed values survive a rejected save.
 * `runSync` is for syncs only: it is not a transition, because a pending transition holds back the results of every
 * other one in the tab.
 */
export function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [syncing, setSyncing] = useState(false);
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
  const runSync = async (action: () => Promise<Result>) => {
    setWhich("sync");
    setResult(null);
    setSyncing(true);
    let r: Result;
    try {
      r = await action();
    } catch {
      r = { ok: false, message: FAILED };
    }
    setResult(r);
    setSyncing(false);
    // The times on Today and the data behind them changed.
    router.refresh();
    return r;
  };
  return {
    pending,
    syncing,
    result,
    run,
    runSync,
    busy: (name: string) => (name === "sync" ? syncing : pending && which === name),
  };
}

/** Asks Muster to sync one service, or all connected ones. A plain request: see api/sync. */
export async function requestSync(source: "jira" | "github" | "all"): Promise<Result> {
  const res = await fetch("/api/sync", { method: "POST", body: JSON.stringify({ source }) });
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

/** A form with a single Save button. */
export function SaveForm({
  action,
  children,
  label = "Save",
  className = "",
  reset = false,
}: {
  action: (form: FormData) => Promise<Result>;
  children: ReactNode;
  label?: string;
  className?: string;
  reset?: boolean;
}) {
  const { pending, result, run } = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    run(
      "save",
      () => action(data),
      (r) => {
        if (r.ok && reset) form.reset();
        // A stored key is not kept on screen, so a later save cannot send it to another address.
        if (r.saved) {
          const secret = form.elements.namedItem("token") as HTMLInputElement | null;
          if (secret) secret.value = "";
        }
      },
    );
  };
  return (
    <form onSubmit={submit} className={className} noValidate>
      {children}
      <Button type="submit" kind="primary" disabled={pending} className="mt-4">
        {pending ? "Saving…" : label}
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
