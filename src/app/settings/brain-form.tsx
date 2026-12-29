"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button, Field, inputClass } from "@/components/ui";

type Answer = { ok: boolean; message: string; confirm?: boolean };

export function BrainForm({ repo }: { repo: string }) {
  const router = useRouter();
  const [value, setValue] = useState(repo);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);

  const send = async (body: object) => {
    setBusy(true);
    setAnswer(null);
    try {
      const res = await fetch("/api/brain", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, from: "live" }),
      });
      setAnswer(await res.json());
    } catch {
      setAnswer({ ok: false, message: "Troop did not answer." });
    }
    setBusy(false);
    router.refresh();
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void send({ action: "save", repo: value });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field label="Repository" htmlFor="brain-repo">
        <input
          id="brain-repo"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setAnswer(null);
          }}
          placeholder="your-name/team-brain"
          autoCapitalize="none"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" kind="primary" disabled={busy}>
          {busy ? "Working…" : "Save"}
        </Button>
        {answer?.confirm && (
          <Button disabled={busy} onClick={() => send({ action: "save", repo: value, confirmInternal: true })}>
            Use it anyway
          </Button>
        )}
        {repo && (
          <Button disabled={busy} onClick={() => send({ action: "off" })}>
            Turn off
          </Button>
        )}
      </div>
      {answer && (
        <p role="status" className="text-sm break-words">
          {answer.message}
        </p>
      )}
    </form>
  );
}
