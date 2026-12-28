"use client";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button, Field, Info, inputClass } from "@/components/ui";
import { connectGoogle, disconnectGoogle } from "./actions";
import { ActionButton } from "./form";

/** What the callback page says back, by the word it sends. */
const OUTCOME: Record<string, string> = {
  connected: "Google Calendar connected.",
  cancelled: "Sign-in was cancelled. Press Connect to try again.",
  blocked: "Your company blocks this app. Ask your Google Workspace admin.",
  expired: "Sign-in expired. Press Connect again.",
  failed: "Google sign-in failed. Press Connect again.",
};

export function GoogleForm({ clientId, saved, connected }: { clientId: string; saved: boolean; connected: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const outcome = useSearchParams().get("google");
  const shown = message || (outcome ? (OUTCOME[outcome] ?? "") : "");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const r = await connectGoogle(new FormData(e.currentTarget));
    if (r.ok && r.url) {
      window.location.assign(r.url);
      return;
    }
    setMessage(r.message);
    setBusy(false);
  }

  return (
    <div className="grid gap-4">
      <Info label="Setup steps">
        <ol className="grid list-decimal gap-1 pl-5">
          <li>
            Create a project at{" "}
            <a href="https://console.cloud.google.com" target="_blank" rel="noreferrer" className="underline">
              console.cloud.google.com
            </a>{" "}
            and turn on the Google Calendar API.
          </li>
          <li>Consent screen: choose Internal. External must be published, or sign-in ends after 7 days.</li>
          <li>Create an OAuth client, type Desktop app.</li>
          <li>Paste the client ID and secret here, then press Connect.</li>
        </ol>
      </Info>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <Field label="Client ID" htmlFor="google-client">
          <input
            id="google-client"
            name="clientId"
            defaultValue={clientId}
            placeholder="123456-abc.apps.googleusercontent.com"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className={inputClass}
          />
        </Field>
        <Field label="Client secret" htmlFor="google-secret">
          <input
            id="google-secret"
            name="secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={saved ? "Saved, leave empty to keep" : ""}
            className={inputClass}
          />
        </Field>
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? "Opening Google…" : "Connect"}
          </Button>
        </div>
        {shown && (
          <p role="status" className="text-sm break-words">
            {shown}
          </p>
        )}
      </form>
      {connected && (
        <div>
          <ActionButton action={disconnectGoogle} pendingLabel="Disconnecting…">
            Disconnect
          </ActionButton>
        </div>
      )}
    </div>
  );
}
