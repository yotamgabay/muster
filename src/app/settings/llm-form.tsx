"use client";
import type { FormEvent } from "react";
import { Button, Field, Info, inputClass } from "@/components/ui";
import { saveLlm } from "./actions";
import { requestCheck, SaveForm, Status, useAction } from "./form";

/**
 * The LiteLLM address and key, saved and checked. The model name field is always there once an address is saved: it
 * shows the name typed by hand, and a new name can be tried once.
 */
export function LlmForm({ url, saved, model }: { url: string; saved: boolean; model: string }) {
  return (
    <>
      <SaveForm action={saveLlm} label="Save and check" check>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field
            label="Address"
            htmlFor="llm-url"
            info={
              <Info label="What LiteLLM receives">
                Writes meeting summaries and answers Ask Shlomi questions. It gets transcripts, and for a question: your
                recent turns and the data needed to answer, such as names, tickets, summaries, transcript lines and
                Knowledge notes. Private 1:1 notes are never read. Recordings are not sent.
              </Info>
            }
          >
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
          <Field label="Key" htmlFor="llm-key">
            <input
              id="llm-key"
              name="token"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={saved ? "Saved, leave empty to keep" : ""}
              className={inputClass}
            />
          </Field>
        </div>
      </SaveForm>
      {url && <ByHand key={url} model={model} />}
    </>
  );
}

/** A model name typed by hand, tried with one tiny request. Saved only when it works. */
function ByHand({ model }: { model: string }) {
  const { result, runSync, busy } = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void runSync("model", () => requestCheck("llm-model", data));
  };
  return (
    <form onSubmit={submit} className="mt-4 grid gap-3 border-t border-line pt-4" noValidate>
      <Field
        label="Model name"
        htmlFor="llm-model"
        info={
          <Info label="About the model name">
            If the check finds no model that writes text, type the name of one exactly as LiteLLM lists it. It is tried
            once, and saved only if it answers.
            {model && (
              <span className="mt-2 block break-words">{`Saved: ${model}. Used when the server's list gives no model.`}</span>
            )}
          </Info>
        }
      >
        <input
          key={model}
          id="llm-model"
          name="model"
          defaultValue={model}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <div>
        <Button type="submit" kind="plain" disabled={busy("model")}>
          {busy("model") ? "Trying…" : "Try this model"}
        </Button>
      </div>
      <Status result={result} />
    </form>
  );
}
