"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { useStrings } from "@/components/strings";
import { Button, Field, inputClass } from "@/components/ui";
import { said } from "./said";

type Answer = { ok: boolean; message: string; confirm?: boolean };

/** Network work goes to api/brain. A request that gets no answer reads as a failed one with `silent`. */
async function post(body: object, silent: string): Promise<Answer> {
  try {
    const res = await fetch("/api/brain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, from: "live" }),
    });
    return await res.json();
  } catch {
    return { ok: false, message: silent };
  }
}

/** Disconnect on the Knowledge pane. `connected` is true there, so a refusal is the only thing left to show. */
export function BrainOff() {
  const router = useRouter();
  const strings = useStrings();
  const t = strings.settings;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const off = async () => {
    setBusy(true);
    const answer = await post({ action: "off" }, strings.knowledge.noAnswer);
    setError(answer.ok ? "" : answer.message);
    setBusy(false);
    router.refresh();
  };
  return (
    <>
      <Button className="min-h-11" disabled={busy} onClick={off}>
        {busy ? t.disconnecting : t.disconnect}
      </Button>
      {error && (
        <span role="alert" className="text-sm font-medium text-accent">
          {said(error, t)}
        </span>
      )}
    </>
  );
}

export function BrainForm({ repo, connected }: { repo: string; connected: boolean }) {
  const router = useRouter();
  const strings = useStrings();
  const s = strings.settings;
  const t = s.brain;
  const [value, setValue] = useState(repo);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);

  const send = async (body: object) => {
    setBusy(true);
    setAnswer(null);
    setAnswer(await post(body, strings.knowledge.noAnswer));
    setBusy(false);
    router.refresh();
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void send({ action: "save", repo: value });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field label={t.repo} htmlFor="brain-repo">
        <input
          id="brain-repo"
          dir="ltr"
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
          {busy ? t.working : s.save}
        </Button>
        {answer?.confirm && (
          <Button disabled={busy} onClick={() => send({ action: "save", repo: value, confirmInternal: true })}>
            {t.anyway}
          </Button>
        )}
        {/* Connected, the pane's Disconnect does this; a repository left from another host is turned off here. */}
        {repo && !connected && (
          <Button disabled={busy} onClick={() => send({ action: "off" })}>
            {t.off}
          </Button>
        )}
      </div>
      {answer && (
        <p role="status" className="text-sm break-words">
          {said(answer.message, s)}
        </p>
      )}
    </form>
  );
}
