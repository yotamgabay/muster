"use client";
import { type ComponentProps, type FormEvent, type ReactNode, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import type { Result } from "./actions";

/** Runs one server action at a time. Forms use onSubmit so typed values survive a rejected save. */
export function useAction() {
  const [pending, start] = useTransition();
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
        r = { ok: false, message: "Something went wrong. Reload the page and try again." };
      }
      setResult(r);
      after?.(r);
    });
  };
  return { pending, result, run, busy: (name: string) => pending && which === name };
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
