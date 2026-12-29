/** When notes are proposed, and what happens to the answer. A failure here never touches the summary. */
import { getSettings, type Mode } from "../db";
import { type Asker, isRemote } from "../meetings/models";
import { ModelError } from "../meetings/ollama";
import { SyncError } from "../sync/http";
import { proposeFor } from "./propose";
import * as store from "./store";

/** Only real data, a saved repository on the current host, a LiteLLM model and a meeting that is not a 1:1. */
export function wanted(mode: Mode, meetingId: number, model: string): boolean {
  const s = getSettings(mode);
  const kind = store.meetingInfo(mode, meetingId)?.kind;
  return mode === "live" && !!s.brainRepo && s.brainHost === s.githubHost && isRemote(model) && kind !== "oneonone";
}

export const failure = (e: unknown) =>
  e instanceof SyncError || e instanceof ModelError ? e.message : "The notes could not be proposed.";

/**
 * Asks now and returns what stores the answer, to be called once the summary is saved. null when nothing is asked.
 */
export async function prepare(
  mode: Mode,
  meetingId: number,
  model: string,
  ask: Asker,
  terms: string[],
  signal: AbortSignal,
): Promise<(() => void) | null> {
  if (!wanted(mode, meetingId, model)) return null;
  try {
    const drafts = await proposeFor(mode, meetingId, ask, terms, signal);
    return () => store.replaceProposed(mode, meetingId, drafts);
  } catch (e) {
    signal.throwIfAborted();
    return () => store.saveRun(mode, meetingId, model, failure(e));
  }
}
