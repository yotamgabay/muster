"use client";
import type { FormEvent } from "react";
import { useStrings } from "@/components/strings";
import { Button, Field, Info, inputClass } from "@/components/ui";
import { saveLlm } from "./actions";
import { requestCheck, SaveForm, Status, useAction } from "./form";

/**
 * The LiteLLM address and key, saved and checked. The model name field is always there once an address is saved: it
 * shows the name typed by hand, and a new name can be tried once.
 */
export function LlmForm({ url, saved, model }: { url: string; saved: boolean; model: string }) {
  const s = useStrings().settings;
  const t = s.llm;
  return (
    <>
      <SaveForm action={saveLlm} label={t.saveCheck} check>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field label={t.address} htmlFor="llm-url" info={<Info label={t.receives}>{t.receivesText}</Info>}>
            <input
              id="llm-url"
              name="url"
              dir="ltr"
              defaultValue={url}
              placeholder="https://litellm.yourcompany.com"
              autoCapitalize="none"
              spellCheck={false}
              className={inputClass}
            />
          </Field>
          <Field label={t.key} htmlFor="llm-key">
            <input
              id="llm-key"
              name="token"
              type="password"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              placeholder={saved ? s.savedKeep : ""}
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
  const t = useStrings().settings.llm;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void runSync("model", () => requestCheck("llm-model", data));
  };
  return (
    <form onSubmit={submit} className="mt-4 grid gap-3 border-t border-line pt-4" noValidate>
      <Field
        label={t.model}
        htmlFor="llm-model"
        info={
          <Info label={t.modelHelp}>
            {t.modelText}
            {model && <span className="mt-2 block break-words">{t.modelSaved(model)}</span>}
          </Info>
        }
      >
        <input
          key={model}
          id="llm-model"
          name="model"
          dir="ltr"
          defaultValue={model}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <div>
        <Button type="submit" kind="plain" disabled={busy("model")}>
          {busy("model") ? t.trying : t.tryModel}
        </Button>
      </div>
      <Status result={result} />
    </form>
  );
}
