/** Every model that can write a summary: those behind LiteLLM when it is connected, and those in Ollama. */
import { getMode, getSecret, getSettings } from "../db";
import { SyncError } from "../sync/http";
import { askLite, chatModels, type LlmAccess } from "./litellm";
import { ask as askOllama, localModels } from "./ollama";

export const LITE = "litellm:";
const LOCAL = "ollama:";
export const isRemote = (model: string) => model.startsWith(LITE);

/** The sample team connects to nothing, the same as for Jira and GitHub. */
export function llmAccess(): LlmAccess | null {
  const { llmUrl } = getSettings();
  return getMode() === "live" && llmUrl ? { url: llmUrl, key: getSecret("llmKey") ?? "" } : null;
}
export interface Offer {
  models: { id: string; name: string }[];
  /** Why LiteLLM offers nothing although it is connected. */
  problem: string;
  /** No local model was found and LiteLLM has not answered yet. */
  waiting?: boolean;
}
/**
 * The LiteLLM models offered. When the list gives nothing usable, the model typed by hand (if one was saved) is
 * offered instead; otherwise the reason is the problem.
 */
async function liteModels(a: LlmAccess, typed: string): Promise<{ names: string[]; problem: string }> {
  try {
    return { names: await chatModels(a), problem: "" };
  } catch (e) {
    const problem = e instanceof SyncError ? e.message : "LiteLLM gave an answer Muster could not read.";
    return typed ? { names: [typed], problem: "" } : { names: [], problem };
  }
}
/** `chosen` is the model about to be used: for one in Ollama, LiteLLM is not asked. */
export async function listModels(chosen?: unknown): Promise<Offer> {
  const access = typeof chosen === "string" && chosen.startsWith(LOCAL) ? null : llmAccess();
  const [lite, local] = await Promise.all([
    access ? liteModels(access, getSettings().llmModel) : { names: [], problem: "" },
    localModels(),
  ]);
  return {
    models: [
      ...lite.names.map((name) => ({ id: LITE + name, name })),
      ...(local ?? []).map((name) => ({ id: LOCAL + name, name: `${name} (this computer)` })),
    ],
    problem: lite.problem,
  };
}
export type Asker = (o: {
  system: string;
  text: string;
  schema: object;
  last?: boolean;
  signal: AbortSignal;
}) => Promise<unknown>;
/** Settles the access up front, so a long job never switches servers halfway. */
export function asker(id: string): Asker {
  const access = llmAccess();
  if (isRemote(id) && access) return (o) => askLite(access, { ...o, model: id.slice(LITE.length) });
  return (o) => askOllama({ ...o, model: id.slice(LOCAL.length) });
}
