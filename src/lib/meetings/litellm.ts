/** Models behind a company's LiteLLM proxy. Works with any chat model: nothing here needs a special feature. */
import { liteError, type Net, request, shown } from "../sync/http";

export interface LlmAccess {
  url: string;
  key: string;
}
type Chat = { choices?: { message?: { content?: unknown } }[] };
const net = (key: string): Net => ({
  fetch: (...a) => fetch(...a),
  secret: key,
  hints: {
    unreachable: "Check the address, and your VPN if your company uses one.",
    rejected: "LiteLLM rejected the key. Check it has not expired.",
    certificate: "The certificate of your LiteLLM server is not trusted by this computer.",
  },
});
const headers = (a: LlmAccess) => ({
  "content-type": "application/json",
  ...(a.key ? { authorization: `Bearer ${a.key}` } : {}),
});
/** Models that do something else than write. */
const OTHER = /embed|whisper|transcri|tts|speech|rerank|image|dall-e|moderation/i;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The chat models the key can use. Never an empty list: an empty or unusable list is an error that says why. */
export async function chatModels(a: LlmAccess, signal?: AbortSignal): Promise<string[]> {
  const address = `${a.url}/v1/models`;
  const r = await request<unknown>(
    net(a.key),
    address,
    { headers: headers(a), signal },
    "LiteLLM",
    "the list of models",
    8000,
    1,
  );
  const facts = {
    address,
    status: "200",
    tip: "Check the address. It should be the server's address, such as https://litellm.yourcompany.com, with or without /v1.",
  };
  const notList = () =>
    liteError("LiteLLM answered, but not with a list of models.", { ...facts, said: shown(JSON.stringify(r), a.key) });
  const data = isObject(r) ? r.data : undefined;
  if (!Array.isArray(data)) throw notList();
  if (!data.length)
    throw liteError("This key has no models assigned.", {
      ...facts,
      tip: "Ask whoever runs the LiteLLM server to give this key a model.",
    });
  const ids = data.flatMap((m) => (isObject(m) && typeof m.id === "string" ? [m.id] : []));
  if (!ids.length) throw notList();
  const usable = ids.filter((id) => !OTHER.test(id));
  if (!usable.length)
    throw liteError("The server lists models, but none of them writes text.", {
      ...facts,
      said: shown(`Skipped as not writing text: ${ids.join(", ")}`, a.key),
      tip: "Ask for a chat model for this key, or type a model name in Settings.",
    });
  return usable;
}

/** The text of a chat reply. Anything else is an error that says what came back. */
function replyText(reply: Chat, a: LlmAccess, address: string): string {
  const message = reply?.choices?.[0]?.message;
  if (!isObject(message))
    throw liteError("LiteLLM answered, but not with a chat reply.", {
      address,
      status: "200",
      said: shown(JSON.stringify(reply), a.key),
      tip: "Try another model, or ask whoever runs the LiteLLM server.",
    });
  // An empty text (a refusal, or a model that ran out of room) is read like any other broken answer by the callers.
  return typeof message.content === "string" ? message.content : "";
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
  const address = `${a.url}/v1/chat/completions`;
  const reply = await request<Chat>(
    net(a.key),
    address,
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
  const text = replyText(reply, a, address);
  return o.read ? o.read(text) : readJson(text);
}

/** One tiny chat request, to see that a model name typed by hand works. Plain text is enough for the reply. */
export async function checkModel(a: LlmAccess, model: string): Promise<void> {
  const address = `${a.url}/v1/chat/completions`;
  const reply = await request<Chat>(
    net(a.key),
    address,
    {
      method: "POST",
      headers: headers(a),
      body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply OK" }] }),
    },
    "LiteLLM",
    `the model ${model}`,
    20_000,
    1,
  );
  replyText(reply, a, address);
}

/** Models like to wrap their JSON in a code block or a friendly sentence. Throws SyntaxError when there is none. */
export function readJson(text: string): unknown {
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}
