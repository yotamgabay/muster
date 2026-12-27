import type { Tile } from "@/lib/ask-summary";

/** A press-on, press-off button: used for the count tiles and the view switch. */
export const toggleClass =
  "min-h-9 rounded-full border border-line bg-panel px-3 text-sm tabular-nums hover:border-ink aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-panel";

/** Count tiles. Press one to keep only its rows; press it again to show everything. */
export function AskTiles({
  tiles,
  selected,
  onSelect,
}: {
  tiles: Tile[];
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  if (tiles.length === 0) return null;
  return (
    <fieldset className="flex min-w-0 flex-wrap gap-2" aria-label="Count tiles">
      {tiles.map((t) => {
        const on = selected === t.id;
        return (
          <button
            key={t.id}
            type="button"
            aria-pressed={on}
            onClick={() => onSelect(on ? null : t.id)}
            className={toggleClass}
          >
            {t.label}
          </button>
        );
      })}
    </fieldset>
  );
}
