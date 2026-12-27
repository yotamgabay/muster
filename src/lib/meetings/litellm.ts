/** Models behind a company's LiteLLM proxy. Works with any chat model: nothing here needs a special feature. */
import { type Net, request } from "../sync/http";

export interface LlmAccess {
  url: string;
  key: string;
}
const net: Net = {
  fetch: (...a) => fetch(...a),
  hints: {
    unreachable: "Check the address, and your VPN if your company uses one.",
    rejected: "LiteLLM rejected the key. Check it has not expired.",
    certificate: "The certificate of your LiteLLM server is not trusted by this computer.",
  },
};
const headers = (a: LlmAccess) => ({
  "content-type": "application/json",
  ...(a.key ? { authorization: `Bearer ${a.key}` } : {}),
});
/** Models that do something else than write. */
const OTHER = /embed|whisper|transcri|tts|speech|rerank|image|dall-e|moderation/i;

export async function chatModels(a: LlmAccess, signal?: AbortSignal): Promise<string[]> {
  const r = await request<{ data?: { id?: unknown }[] }>(
    net,
    `${a.url}/v1/models`,
    { headers: headers(a), signal },
    "LiteLLM",
    "the list of models",
    8000,
    1,
  );
  return (r.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string" && !OTHER.test(id));
}

/** Asks for JSON in words, because not every model behind a proxy can be forced into a shape. */
export async function askLite(
  a: LlmAccess,
  o: {
    model: string;
    system: string;
    text: string;
    schema: object;
    signal?: AbortSignal;
    /** Reads the reply text. Defaults to readJson. */
    read?: (content: string) => unknown;
  },
): Promise<unknown> {
  const system = `${o.system}\nAnswer with one JSON object and nothing else. It must fit this schema: ${JSON.stringify(o.schema)}`;
  const reply = await request<{ choices?: { message?: { content?: unknown } }[] }>(
    net,
    `${a.url}/v1/chat/completions`,
    {
      method: "POST",
      headers: headers(a),
      signal: o.signal,
      body: JSON.stringify({
        model: o.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: o.text },
        ],
      }),
    },
    "LiteLLM",
    `the answer of ${o.model}`,
    280_000,
  );
  const content = reply.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? content : "";
  return o.read ? o.read(text) : readJson(text);
}
/** Models like to wrap their JSON in a code block or a friendly sentence. Throws SyntaxError when there is none. */
export function readJson(text: string): unknown {
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}
