"use client";
import { type FormEvent, useState } from "react";
import { Button, Field, inputClass } from "@/components/ui";
import { saveLlm } from "./actions";
import { requestCheck, SaveForm, Status, useAction } from "./form";

/**
 * The LiteLLM address and key, saved and checked. When the check finds no model that writes text, a model name can be
 * typed by hand and tried once.
 */
export function LlmForm({ url, saved }: { url: string; saved: boolean }) {
  const [stuck, setStuck] = useState(false);
  return (
    <>
      <SaveForm action={saveLlm} label="Save and check" check onResult={(r) => setStuck(!r.ok && !!r.saved)}>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label="Address" htmlFor="llm-url">
            <input
              id="llm-url"
              name="url"
              defaultValue={url}
              placeholder="https://litellm.yourcompany.com"
              autoCapitalize="none"
              spellCheck={false}
              className={inputClass}
            />
          </Field>
          <Field label="Key" htmlFor="llm-key" hint={saved ? "Saved. Leave empty to keep it." : undefined}>
            <input
              id="llm-key"
              name="token"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={saved ? "Saved" : ""}
              className={inputClass}
            />
          </Field>
        </div>
      </SaveForm>
      {stuck && <ByHand />}
    </>
  );
}

/** A model name typed by hand, tried with one tiny request. Saved only when it works. */
function ByHand() {
  const { result, runSync, busy } = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void runSync("model", () => requestCheck("llm-model", data));
  };
  return (
    <form onSubmit={submit} className="mt-4 grid gap-3 border-t border-line pt-4" noValidate>
      <p className="text-sm text-dim">
        No model could be used from the check above. Type the name of a model exactly as LiteLLM lists it. It is tried
        once, and used only if it answers.
      </p>
      <Field label="Model name" htmlFor="llm-model">
        <input
          id="llm-model"
          name="model"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <div>
        <Button type="submit" kind="primary" disabled={busy("model")}>
          {busy("model") ? "Trying…" : "Try this model"}
        </Button>
      </div>
      <Status result={result} />
    </form>
  );
}
