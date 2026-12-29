/** One task, decision or question picked anywhere on the meeting page: the timeline, the column and the transcript follow. */
export interface Moment {
  /** The point's id; 0 picks nothing. */
  id: number;
  /** The transcript line it was said on, and when. Null when not known. */
  line: number | null;
  at: number | null;
  /** Play from there, when there is sound. */
  play: boolean;
  /** Open the task to be written. */
  edit?: boolean;
}
export const MOMENT = "troop:moment";
export const NOTHING: Moment = { id: 0, line: null, at: null, play: false };

export function selectMoment(moment: Moment) {
  window.dispatchEvent(new CustomEvent<Moment>(MOMENT, { detail: moment }));
}

/** Returns what stops the listening, so an effect can give it back. */
export function onMoment(heard: (moment: Moment) => void): () => void {
  const listen = (e: Event) => heard((e as CustomEvent<Moment>).detail);
  window.addEventListener(MOMENT, listen);
  return () => window.removeEventListener(MOMENT, listen);
}
