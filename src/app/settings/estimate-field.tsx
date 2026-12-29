"use client";
import type { FormEvent } from "react";
import { useStrings } from "@/components/strings";
import { Button, Field, Info, inputClass } from "@/components/ui";
import type { Result } from "./actions";
import { requestSync, Status, useAction } from "./form";

/**
 * Picks the Jira field the team writes its estimate in. Saving syncs Jira, so the estimates show at once.
 * With no fields listed it offers a sync, or a disabled field when Jira is not connected.
 */
export function EstimateFieldForm({
  options,
  value,
  connected,
  action,
}: {
  /** The labels to choose from, one per Jira field. */
  options: string[];
  value: string;
  connected: boolean;
  action: (form: FormData) => Promise<Result>;
}) {
  const { result, waiting, runSync, busy } = useAction();
  const s = useStrings().settings;
  const t = s.estimate;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const save = async () => {
      const saved = await runSync("save", () => action(data));
      if (saved.ok && connected) await runSync("sync", () => requestSync("jira"));
    };
    void save();
  };
  if (options.length === 0 && connected) {
    return (
      <div>
        <Button kind="primary" disabled={waiting} onClick={() => void runSync("sync", () => requestSync("jira"))}>
          {busy("sync") ? s.connection.syncing : t.syncJira}
        </Button>
        <Status result={result} />
      </div>
    );
  }
  const empty = options.length === 0;
  return (
    <form onSubmit={submit} className="max-w-md" noValidate>
      <Field label={t.field} htmlFor="estimate-field" info={<Info label={t.about}>{t.aboutText}</Info>}>
        <input
          id="estimate-field"
          name="field"
          dir="auto"
          list="jira-fields"
          defaultValue={value}
          placeholder={s.none}
          autoComplete="off"
          disabled={empty}
          className={`${inputClass} disabled:opacity-50`}
        />
      </Field>
      <datalist id="jira-fields">
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
      <Button type="submit" kind="primary" disabled={waiting || empty} className="mt-4">
        {busy("save") ? s.saving : busy("sync") ? s.connection.syncing : s.save}
      </Button>
      <Status result={result} />
    </form>
  );
}
