import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { TeamWord } from "@/lib/meetings/words";
import { removeTeamWord, saveTeamWord } from "./actions";
import { ActionButton, SaveForm } from "./form";

/** The two inputs. The visible labels show only with `labels`; a list has its own header. */
const fields = (heard: string, word: string, labels: boolean) => (
  <>
    <label className="grid min-w-0 gap-1 text-sm">
      {labels && "Heard as"}
      <input
        name="heard"
        aria-label="Heard as"
        defaultValue={heard}
        maxLength={60}
        autoComplete="off"
        className={inputClass}
      />
    </label>
    <label className="grid min-w-0 gap-1 text-sm">
      {labels && "Correct"}
      <input
        name="word"
        aria-label="Correct"
        defaultValue={word}
        maxLength={60}
        autoComplete="off"
        className={inputClass}
      />
    </label>
  </>
);

/** The team's words: what the transcript gets wrong, and the right spelling. */
export function TeamWords({ words, mode }: { words: TeamWord[]; mode: Mode }) {
  const listed = words.length > 0;
  return (
    <div className="max-w-2xl">
      {listed && (
        // The same columns as a row: a hidden copy of its button holds the width.
        <div aria-hidden="true" className="flex gap-x-3 text-sm text-dim">
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-x-2">
            <span>Heard as</span>
            <span>Correct</span>
            <div className="invisible h-0 overflow-hidden">
              <Button disabled>Save</Button>
            </div>
          </div>
          <div className="invisible h-0 overflow-hidden">
            <Button disabled>Remove</Button>
          </div>
        </div>
      )}
      {listed && (
        <div className="max-h-80 min-w-0 overflow-y-auto">
          <ul className="divide-y divide-line">
            {words.map((w) => (
              // Keyed by the saved values, so a row shows what was stored after a save.
              <li key={`${w.id}-${w.heard}-${w.word}`} className="flex items-start gap-x-3">
                <SaveForm inline action={saveTeamWord.bind(null, mode, w.id)} className="min-w-0 flex-1 py-2">
                  {fields(w.heard, w.word, false)}
                </SaveForm>
                <div className="py-2">
                  <ActionButton action={removeTeamWord.bind(null, mode, w.id)} pendingLabel="Removing…">
                    Remove
                  </ActionButton>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {listed ? (
        <div className="mt-4 flex items-start gap-x-3">
          <SaveForm inline action={saveTeamWord.bind(null, mode, null)} label="Add" reset className="min-w-0 flex-1">
            {fields("", "", false)}
          </SaveForm>
          <div className="invisible h-0 overflow-hidden">
            <Button disabled>Remove</Button>
          </div>
        </div>
      ) : (
        <SaveForm inline action={saveTeamWord.bind(null, mode, null)} label="Add" reset>
          {fields("", "", true)}
        </SaveForm>
      )}
    </div>
  );
}
