/** The only door to a language model. It always knocks on this computer, so a transcript cannot leave it. */
import { request } from "node:http";

const PORT = Number(process.env.MUSTER_OLLAMA_PORT) || 11434;
const LIMIT = 4_000_000;

export class ModelError extends Error {}

/** fetch gives up after five minutes without a reply; a laptop can think for longer than that. */
function call(path: string, body: object | null, timeout: number, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: PORT, path, method: body ? "POST" : "GET", timeout, signal },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("error", reject);
        res.on("data", (part: string) => {
          text += part;
          if (text.length > LIMIT) req.destroy(new ModelError("The model's answer was too long."));
        });
        res.on("end", () => {
          if (res.statusCode === 404) return reject(new ModelError("That model is not installed in Ollama."));
          if (res.statusCode !== 200)
            return reject(new ModelError("Ollama could not run the model. It may need more free memory."));
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new ModelError("Ollama gave an answer Muster could not read."));
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new ModelError("The model took too long to answer.")));
    req.on("error", (e: NodeJS.ErrnoException) =>
      reject(e.code === "ECONNREFUSED" ? new ModelError("Ollama is not running on this computer.") : e),
    );
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

type Listed = { name?: unknown; remote_host?: unknown; remote_model?: unknown };
/** Installed models, or null when Ollama is not running. Models that Ollama runs in its cloud are left out. */
export async function localModels(): Promise<string[] | null> {
  try {
    const { models } = (await call("/api/tags", null, 1500)) as { models?: Listed[] };
    return (models ?? [])
      .filter((m) => !m.remote_host && !m.remote_model)
      .map((m) => m.name)
      .filter((n): n is string => typeof n === "string" && !/cloud$/i.test(n) && !/embed/i.test(n));
  } catch {
    return null;
  }
}

/** Asks for JSON in the given shape. `last` frees the model's memory straight after the answer. */
export async function ask(o: {
  model: string;
  system: string;
  text: string;
  schema: object;
  last?: boolean;
  signal?: AbortSignal;
}): Promise<unknown> {
  const reply = (await call(
    "/api/chat",
    {
      model: o.model,
      stream: false,
      think: false,
      format: o.schema,
      keep_alive: o.last ? 0 : "2m",
      options: { temperature: 0.1, num_ctx: 8192, num_predict: 1500 },
      messages: [
        { role: "system", content: o.system },
        { role: "user", content: o.text },
      ],
    },
    40 * 60_000,
    o.signal,
  )) as { message?: { content?: unknown } };
  const content = reply.message?.content;
  if (typeof content !== "string") throw new ModelError("Ollama gave an answer Muster could not read.");
  return JSON.parse(content);
}
