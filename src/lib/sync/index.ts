import type { SyncRun } from "../types";
/** Runs one source, stores the result, records a sync_run. Never throws: failures come back as { ok: false, message }. */
export async function syncJira(): Promise<{ ok: boolean; message: string }> { throw new Error("not implemented"); }
export async function syncGithub(): Promise<{ ok: boolean; message: string }> { throw new Error("not implemented"); }
export type { SyncRun };
