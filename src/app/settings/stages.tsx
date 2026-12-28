"use client";
import { useState } from "react";
import { Field, Info, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { saveStages } from "./actions";
import { SaveForm } from "./form";

const STAGES = [
  ["devStatuses", "In development"],
  ["reviewStatuses", "In review"],
  ["doneStatuses", "Done"],
  ["blockedStatuses", "Blocked"],
] as const;
type Key = (typeof STAGES)[number][0];
const split = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export function StagesForm({ initial, seen, page }: { initial: Record<Key, string[]>; seen: string[]; page: Mode }) {
  const [values, setValues] = useState<Record<Key, string>>({
    devStatuses: initial.devStatuses.join(", "),
    reviewStatuses: initial.reviewStatuses.join(", "),
    doneStatuses: initial.doneStatuses.join(", "),
    blockedStatuses: initial.blockedStatuses.join(", "),
  });
  const used = new Set(
    Object.values(values)
      .flatMap(split)
      .map((s) => s.toLowerCase()),
  );
  const unused = seen.filter((s) => !used.has(s.toLowerCase()));
  return (
    <SaveForm action={saveStages.bind(null, page)}>
      <div className="space-y-4">
        {STAGES.map(([key, label]) => (
          <Field
            key={key}
            label={label}
            htmlFor={key}
            info={
              key === "devStatuses" ? (
                <Info label="About stages">Jira status names for each stage, separated by commas.</Info>
              ) : undefined
            }
          >
            <input
              id={key}
              name={key}
              value={values[key]}
              onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              spellCheck={false}
              className={inputClass}
            />
            {unused.length > 0 && (
              <details className="mt-1 text-sm">
                <summary className="text-dim">Add a status from your data</summary>
                <div className="mt-2 flex flex-wrap gap-2">
                  {unused.map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-label={`Add ${s} to ${label}`}
                      className="min-h-8 rounded-md border border-line px-2 hover:border-ink"
                      onClick={() => setValues({ ...values, [key]: [...split(values[key]), s].join(", ") })}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </details>
            )}
          </Field>
        ))}
      </div>
    </SaveForm>
  );
}
