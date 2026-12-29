/** How long Shlomi stays awake after the last touch of the page. */
export const REST_MS = 30_000;

const INPUTS = ["pointermove", "pointerdown", "keydown", "wheel", "scroll"] as const;

/**
 * Tells whether Shlomi is awake: the page is shown and someone touched it within `ms`. Otherwise he rests and no timer
 * runs. One timer at a time; input only stores when it happened, so it is not re-armed on each event.
 * Returns the function that stops watching.
 */
export function watchAwake(
  win: EventTarget,
  doc: Document,
  onChange: (awake: boolean) => void,
  ms = REST_MS,
): () => void {
  let awake = !doc.hidden;
  let last = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stopTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const set = (next: boolean) => {
    if (next === awake) return;
    awake = next;
    onChange(next);
  };
  const arm = () => {
    stopTimer();
    if (!awake) return;
    const left = last + ms - Date.now();
    if (left <= 0) set(false);
    else timer = setTimeout(arm, left);
  };
  const onInput = () => {
    if (doc.hidden) return;
    last = Date.now();
    if (!awake) {
      awake = true;
      onChange(true);
    }
    if (timer === undefined) arm();
  };
  const onVisibility = () => {
    if (doc.hidden) {
      stopTimer();
      set(false);
      return;
    }
    last = Date.now();
    set(true);
    arm();
  };

  for (const name of INPUTS) win.addEventListener(name, onInput, { capture: true, passive: true });
  doc.addEventListener("visibilitychange", onVisibility);
  arm();
  return () => {
    stopTimer();
    for (const name of INPUTS) win.removeEventListener(name, onInput, { capture: true });
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}
