import { PRESENCE_META } from "@/components/ui";
import { PRESENCE, type PresenceStatus } from "@/lib/types";
import { type Brush, LETTER } from "./cells";
import type { Words } from "./board";

const BRUSHES: Brush[] = [...PRESENCE, null];

export function BrushBar({
  brush,
  onPick,
  words: w,
  presence,
}: {
  brush: Brush;
  onPick: (brush: Brush) => void;
  words: Words;
  presence: Record<PresenceStatus, string>;
}) {
  return (
    <fieldset className="flex min-w-0 flex-wrap gap-2">
      <legend className="sr-only">{w.brush}</legend>
      {BRUSHES.map((b) => (
        <button
          key={b ?? "clear"}
          type="button"
          aria-pressed={brush === b}
          title={w.keyHint(b ? PRESENCE_META[b].letter : w.backspace)}
          onClick={() => onPick(b)}
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-2.5 font-medium ${brush === b ? "border-brand bg-sunk ring-1 ring-brand" : "border-line hover:border-ink"}`}
        >
          <span
            aria-hidden
            className={`grid size-6 place-items-center rounded-sm text-sm ${b ? `${PRESENCE_META[b].bg} ${LETTER[b]}` : "border border-dim text-dim"}`}
          >
            {b ? PRESENCE_META[b].letter : "⌫"}
          </span>
          {b ? presence[b] : w.clear}
        </button>
      ))}
    </fieldset>
  );
}
