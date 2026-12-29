"use client";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { useStrings } from "@/components/strings";
import { Button, Field, Info, inputClass } from "@/components/ui";
import { connectGoogle, disconnectGoogle } from "./actions";
import { ActionButton } from "./form";
import { said } from "./said";

export function GoogleForm({ clientId, saved, connected }: { clientId: string; saved: boolean; connected: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const strings = useStrings();
  const s = strings.settings;
  const t = s.google;
  const outcome = useSearchParams().get("google");
  // The word from the callback counts only when it fits the state: "connected" while connected, the others while not.
  const fits = (outcome === "connected") === connected;
  // What the callback page says back, by the word it sends.
  const words: Record<string, string> = t.outcome;
  const fromPage = outcome && fits ? (words[outcome] ?? "") : "";
  const shown = message ? said(message, s) : fromPage;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await connectGoogle(new FormData(e.currentTarget));
      if (r.ok && r.url) {
        window.location.assign(r.url);
        return;
      }
      setMessage(r.message);
    } catch {
      setMessage(strings.review.notSavedRunning);
    }
    setBusy(false);
  }

  return (
    <div className="grid gap-4">
      <Info label={t.steps}>
        <ol className="grid list-decimal gap-1 ps-5">
          <li>
            {t.createBefore}{" "}
            <a href="https://console.cloud.google.com" target="_blank" rel="noreferrer" className="underline">
              console.cloud.google.com
            </a>{" "}
            {t.createAfter}
          </li>
          <li>{t.consent}</li>
          <li>{t.client}</li>
          <li>{t.paste}</li>
        </ol>
      </Info>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <Field label={t.clientId} htmlFor="google-client">
          <input
            id="google-client"
            name="clientId"
            dir="ltr"
            defaultValue={clientId}
            placeholder="123456-abc.apps.googleusercontent.com"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className={inputClass}
          />
        </Field>
        <Field label={t.secret} htmlFor="google-secret">
          <input
            id="google-secret"
            name="secret"
            type="password"
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            placeholder={saved ? s.savedKeep : ""}
            className={inputClass}
          />
        </Field>
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? t.opening : s.connect}
          </Button>
        </div>
        {shown && (
          <p role="status" className="text-sm break-words">
            {shown}
          </p>
        )}
      </form>
      {/* Connected, the pane's own Disconnect does this; a saved ID with no sign-in can only be forgotten here. */}
      {!connected && (clientId || saved) && (
        <div>
          <ActionButton action={disconnectGoogle} pendingLabel={s.disconnecting}>
            {s.disconnect}
          </ActionButton>
        </div>
      )}
    </div>
  );
}
