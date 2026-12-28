import { inputClass, Panel } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { TeamWord } from "@/lib/meetings/words";
import { removeTeamWord, saveTeamWord } from "./actions";
import { ActionButton, SaveForm } from "./form";

const fields = (heard: string, word: string) => (
  <>
    <label className="grid min-w-0 gap-1 text-sm">
      Heard as
      <input name="heard" defaultValue={heard} maxLength={60} autoComplete="off" className={inputClass} />
    </label>
    <label className="grid min-w-0 gap-1 text-sm">
      Correct
      <input name="word" defaultValue={word} maxLength={60} autoComplete="off" className={inputClass} />
    </label>
  </>
);

/** The team's words: what the transcript gets wrong, and the right spelling. Kept on this computer; nothing is sent. */
export function TeamWords({ words, mode }: { words: TeamWord[]; mode: Mode }) {
  return (
    <Panel title="Team words">
      {words.length > 0 ? (
        <div className="max-h-80 min-w-0 overflow-y-auto">
          <ul className="divide-y divide-line">
            {words.map((w) => (
              // Keyed by the saved values, so a row shows what was stored after a save.
              <li key={`${w.id}-${w.heard}-${w.word}`} className="flex flex-wrap items-start gap-x-3">
                <SaveForm
                  action={saveTeamWord.bind(null, mode, w.id)}
                  className="grid min-w-0 flex-1 gap-2 py-2 sm:grid-cols-2"
                >
                  {fields(w.heard, w.word)}
                </SaveForm>
                <div className="pt-[2.25rem]">
                  <ActionButton action={removeTeamWord.bind(null, mode, w.id)} pendingLabel="Removing…">
                    Remove
                  </ActionButton>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-dim">No team words yet.</p>
      )}
      <div className="mt-4 border-t border-line pt-4">
        <SaveForm
          action={saveTeamWord.bind(null, mode, null)}
          label="Add"
          reset
          className="grid min-w-0 gap-2 sm:grid-cols-2"
        >
          {fields("", "")}
        </SaveForm>
      </div>
    </Panel>
  );
}
