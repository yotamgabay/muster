/** Turning a program's question into a strict answer, and working out who should give it. */
import type { Actor, AnswerValue, Artifact, Ask, Idea } from "./types";

export interface Assignment {
  actor: Actor;
  /** Whether an agent may change files. */
  writes: boolean;
  /** The task without the routing lines. */
  task: string;
  /** For the host: the check to run. */
  check: string | null;
}

/**
 * Programs name who does a step in plain words, using Rein's own templates:
 * - `askUser(...)`: the lead
 * - `delegate(model="light writer", ...)`: an agent; "strong" or "light", "writer" or "reader"
 * - `Run the check "tests".`: Muster itself, so an agent cannot claim that a check passed
 * Anything else is a question about the code for a light agent that only reads.
 */
export function assign(ask: Ask): Assignment {
  const text = ask.instruction.trim();
  const user = /^Ask the user:\s*([\s\S]+)$/.exec(text);
  if (user?.[1]) return { actor: "you", writes: false, task: user[1], check: null };
  const check = /^Run the check "([a-z-]+)"\.$/.exec(text);
  if (check?.[1]) return { actor: "host", writes: false, task: text, check: check[1] };
  const agent = /^Delegate this task to a subagent\.\s*\nModel: (.*)\nTask: ([\s\S]+)$/.exec(text);
  if (agent?.[1] && agent[2]) {
    const role = agent[1].toLowerCase();
    return {
      actor: /\bstrong\b/.test(role) ? "strong" : "light",
      writes: /\bwriter\b/.test(role),
      task: agent[2],
      check: null,
    };
  }
  return { actor: "light", writes: false, task: text, check: null };
}

/**
 * A function called with `await` ends in a word, which Rein then asks to hear back. When the word is
 * one of the accepted answers there is nothing to think about, so no agent is needed.
 */
export function echoed(ask: Ask): AnswerValue | null {
  const match = /^([\s\S]*?)\s*\n\s*\nThen answer `[^`]+` with the result\.$/.exec(ask.instruction);
  const word = match?.[1]?.trim();
  if (word === undefined) return null;
  if (ask.type === "union" && ask.options?.includes(word)) return word;
  if (ask.type === "boolean" && /^(yes|no|true|false)$/.test(word)) return word === "yes" || word === "true";
  return null;
}

interface FieldShape {
  type: string;
  options: string[] | null;
  description?: string;
}
const fieldSchema = (f: FieldShape) => ({
  type: f.type === "boolean" ? "boolean" : "string",
  ...(f.options ? { enum: f.options } : {}),
  ...(f.description ? { description: f.description } : {}),
});

/** JSON Schema for the agent's reply: the answer itself, plus a short note for the lead. */
export function answerSchema(ask: Ask) {
  const answer =
    ask.type === "struct"
      ? {
          type: "object",
          properties: Object.fromEntries(ask.fields.map((f) => [f.name, fieldSchema(f)])),
          required: ask.fields.map((f) => f.name),
          additionalProperties: false,
        }
      : fieldSchema({ ...ask, description: ask.question });
  return {
    type: "object",
    properties: {
      answer,
      note: {
        type: "string",
        description: "One or two plain sentences on what you did or found, for a busy team lead.",
      },
    },
    required: ["answer", "note"],
    additionalProperties: false,
  };
}

function parseScalar(f: FieldShape, v: unknown): boolean | string | null {
  if (f.type === "boolean") return typeof v === "boolean" ? v : null;
  if (typeof v !== "string" || !v.trim()) return null;
  return f.options && !f.options.includes(v) ? null : v;
}

/** The value if it is exactly what the question allows, else null. Used for agents and for the lead's form alike. */
export function parseAnswer(ask: Ask, v: unknown): AnswerValue | null {
  if (ask.type !== "struct") return parseScalar(ask, v);
  if (typeof v !== "object" || v === null) return null;
  const given = v as Record<string, unknown>;
  const out: Record<string, boolean | string> = {};
  for (const f of ask.fields) {
    const x = parseScalar(f, given[f.name]);
    if (x === null) return null;
    out[f.name] = x;
  }
  return out;
}

/** The ideas that a run left in ideas.json. An agent wrote that file, so anything that does not fit is dropped. */
export function readIdeas(artifacts: Artifact[]): Idea[] {
  const file = artifacts.find((a) => a.name === "ideas.json");
  if (!file) return [];
  try {
    const list: unknown = JSON.parse(file.content);
    if (!Array.isArray(list)) return [];
    return list.slice(0, 8).flatMap((x: Partial<Record<keyof Idea, unknown>> | null) => {
      const { title, who, idea } = x ?? {};
      if (typeof title !== "string" || typeof idea !== "string" || !title.trim() || !idea.trim()) return [];
      return [
        { title: title.slice(0, 80), who: typeof who === "string" ? who.slice(0, 120) : "", idea: idea.slice(0, 2000) },
      ];
    });
  } catch {
    return [];
  }
}
