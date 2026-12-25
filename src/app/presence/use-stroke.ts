import { useEffect, useRef, useState } from "react";
import { type Brush, keyOf, type Patch, type Target } from "./cells";

/** Row and column on the board. */
export type Pos = { r: number; c: number };

/**
 * A drag across the board. `block` lists the squares a status would change between two positions.
 * `draft` is what has been dragged over so far; `onDone` receives it when the pointer lifts.
 */
export function useStroke(block: (a: Pos, b: Pos, status: Brush) => Target[], onDone: (patch: Patch) => void) {
  const stroke = useRef<{ targets: Map<string, Target>; last: Pos; status: Brush } | null>(null);
  const [draft, setDraft] = useState<Patch | null>(null);

  function extend(to: Pos) {
    const s = stroke.current;
    if (!s) return;
    // Fill the block between the last cell and this one, so a fast drag leaves no gaps.
    for (const t of block(s.last, to, s.status)) s.targets.set(keyOf(t.memberId, t.day), t);
    s.last = to;
    setDraft({ targets: [...s.targets.values()], status: s.status });
  }
  function begin(at: Pos, status: Brush) {
    stroke.current = { targets: new Map(), last: at, status };
    extend(at);
  }
  function finish() {
    const s = stroke.current;
    if (!s) return;
    stroke.current = null;
    setDraft(null);
    onDone({ targets: [...s.targets.values()], status: s.status });
  }

  // The pointer may be released outside the board, so listen on the window, with the latest `finish`.
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  useEffect(() => {
    const up = () => finishRef.current();
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  return { draft, begin, extend, finish, dragging: () => stroke.current !== null };
}
