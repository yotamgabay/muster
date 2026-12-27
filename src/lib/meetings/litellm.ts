/** Models behind a company's LiteLLM proxy. Works with any chat model: nothing here needs a special feature. */
import { liteError, type Net, request, SyncError, shown } from "../sync/http";

export interface LlmAccess {
  url: string;
  key: string;
}
type Chat = { choices?: { message?: { content?: unknown } }[] };
/** How the key is sent: the LiteLLM header alone, or Authorization: Bearer. Never both at once. */
type Style = "key" | "bearer";
const net = (key: string): Net => ({
  fetch: (...a) => fetch(...a),
  secret: key,
  hints: {
    unreachable: "Check the address, and your VPN if your company uses one.",
    rejected: "LiteLLM rejected the key. Check it has not expired.",
    certificate: "The certificate of your LiteLLM server is not trusted by this computer.",
  },
});
/** The headers of one style. With no key, none of the key headers. */
function headers(a: LlmAccess, style: Style): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (a.key) {
    if (style === "key") h["x-litellm-api-key"] = a.key;
    else h.authorization = `Bearer ${a.key}`;
  }
  return h;
}
/**
 * The style that last worked, per address and key. `denied` is set when the other style got a 401 and this one a 403:
 * the server reads this header and refuses the team. Kept in memory only: nothing is saved or logged.
 */
const worked = new Map<string, { style: Style; denied: boolean }>();
const memo = (a: LlmAccess) => `${a.url} ${a.key}`;
/** The styles to try in order: the one that worked last, then the other. With no key there is only one try. */
function styles(a: LlmAccess): Style[] {
  if (!a.key) return ["key"];
  return worked.get(memo(a))?.style === "bearer" ? ["bearer", "key"] : ["key", "bearer"];
}
function learn(a: LlmAccess, style: Style, denied = false) {
  if (a.key) worked.set(memo(a), { style, denied });
}
/** A 403 from the style that was remembered as denied: the other style is not tried, as it would only repeat the refusal. */
const final = (a: LlmAccess, style: Style, e: unknown) => {
  const w = worked.get(memo(a));
  return e instanceof SyncError && e.status === 403 && w?.style === style && w.denied;
};
/** Two refusals, one 403 and one 401: the style with the 403 is the one the server reads, so it is remembered as denied. Two 403s show nothing. */
function rememberDenied(a: LlmAccess, tried: [Style, SyncError][]) {
  if (tried.length !== 2) return;
  const forbidden = tried.find(([, e]) => e.status === 403);
  const unauthorized = tried.find(([, e]) => e.status === 401);
  if (forbidden && unauthorized) learn(a, forbidden[0], true);
}
/** The server refused this style: a redirect, a 401 or 403, or a 200 that is not data (a login page). The other may work. */
const refused = (e: unknown) =>
  e instanceof SyncError &&
  e.status !== undefined &&
  (e.status === 200 || e.status === 401 || e.status === 403 || (e.status >= 300 && e.status < 400));
/** No HTTP answer at all (unreachable, timed out): asking again only makes the wait longer. */
const noAnswer = (e: unknown) => !(e instanceof SyncError) || e.status === undefined;
/** Which refusal to show: the first, except that a 403 (the key was read) says more than any other. */
const telling = (first: unknown, next: unknown) =>
  first === undefined || ((first as SyncError).status !== 403 && (next as SyncError).status === 403) ? next : first;
/**
 * Sends with the remembered style first. The other style is tried only when the server refuses this one.
 * When both are refused, the error shown is LiteLLM's 403 if there is one, else the first refusal: a 401 may come from the style the server does not read.
 * A first 403 also wins over a later error (not a refusal) from the other style.
 * A style that once gave the only 403 is not followed by the other while it keeps answering 403.
 */
async function inStyles<T>(a: LlmAccess, send: (h: Record<string, string>) => Promise<T>): Promise<T> {
  let refusal: unknown;
  const tried: [Style, SyncError][] = [];
  for (const style of styles(a)) {
    try {
      const value = await send(headers(a, style));
      learn(a, style);
      return value;
    } catch (e) {
      if (!refused(e)) throw !noAnswer(e) && (refusal as SyncError | undefined)?.status === 403 ? refusal : e;
      if (final(a, style, e)) throw e;
      tried.push([style, e as SyncError]);
      refusal = telling(refusal, e);
    }
  }
  rememberDenied(a, tried);
  throw refusal;
}
/** Models that do something else than write. */
const OTHER =
  /(^|[/.])(text-embedding-|gemini-embedding-|textembedding-|multimodalembedding|imagen-\d|imagegeneration|stable-image-|playai-tts|embed-(english|multilingual|v-?\d)|(titan|nomic|mxbai|snowflake-arctic)-embed|titan-image|bge-|(distil-)?whisper(-\d|-large)|tts-\d|dall-e-\d|gpt-image-|(omni|text)-moderation|rerank-(english|multilingual|v\d))|(^|\/)(embed(ding)?s?|whisper|tts|speech|image|dall-e|rerank|moderation|transcri(be|ption))$|(^|\/)(gpt|gemini)-[\w.-]*-(tts|transcribe)(-|$)|(^|\/)(chatgpt-image-|(gemini|grok)-[\w.-]*-image(-|$))|[-_](embed$|embeddings?(-v?\d[\w.:]*)?$|reranker([-_]|$))/i;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The models of /model/info that write text (mode chat or responses, or none), once each. Their settings are never read. `skipped` holds the names dropped for their mode. */
function fromModelInfo(r: unknown): { names: string[]; skipped: string[] } {
  const data = isObject(r) ? r.data : undefined;
  if (!Array.isArray(data)) return { names: [], skipped: [] };
  const names = new Set<string>();
  const skipped = new Set<string>();
  for (const m of data) {
    const name = isObject(m) ? m.model_name : undefined;
    if (typeof name !== "string") continue;
    const info: Record<string, unknown> = isObject(m) && isObject(m.model_info) ? m.model_info : {};
    if (typeof info.mode === "string" && info.mode !== "chat" && info.mode !== "responses") {
      skipped.add(name);
      continue;
    }
    names.add(name);
  }
  return { names: [...names], skipped: [...skipped] };
}

/** The names in /v1/models, without the ones that do something else than write. Anything else is an error that says why. */
function fromV1(r: unknown, a: LlmAccess, skipped: string[]): string[] {
  const address = `${a.url}/v1/models`;
  const facts = {
    address,
    status: "200",
    tip: "Check the address. It should be the server's address, such as https://litellm.yourcompany.com, with or without /v1.",
  };
  const notList = () =>
    liteError("LiteLLM answered, but not with a list of models.", { ...facts, said: shown(JSON.stringify(r), a.key) });
  const data = isObject(r) ? r.data : undefined;
  if (!Array.isArray(data)) throw notList();
  if (!data.length && !skipped.length)
    throw liteError("This key has no models assigned.", {
      ...facts,
      tip: "Ask whoever runs the LiteLLM server to give this key a model.",
    });
  const ids = data.flatMap((m) => (isObject(m) && typeof m.id === "string" ? [m.id] : []));
  if (data.length && !ids.length) throw notList();
  const usable = ids.filter((id) => !OTHER.test(id) && !skipped.includes(id));
  if (!usable.length) {
    const named = [...new Set([...ids, ...skipped])];
    throw liteError("The server lists models, but none of them writes text.", {
      ...facts,
      said: shown(`Skipped as not writing text: ${named.join(", ")}`, a.key),
      tip: "Ask for a chat model for this key, or type one under Model name in Settings, LiteLLM.",
    });
  }
  return usable;
}

/**
 * The chat models the key can use. The list is read from /model/info, else /v1/models, in each header style in turn.
 * Never an empty list: an empty or unusable list is an error that says why.
 */
export async function chatModels(a: LlmAccess, signal?: AbortSignal): Promise<string[]> {
  let problem: unknown; // what /v1/models said, from a style the server did not refuse
  let refusal: unknown;
  const tried: [Style, SyncError][] = []; // the /v1/models refusals, one per style
  for (const style of styles(a)) {
    const init: RequestInit = { headers: headers(a, style), signal };
    const read = (path: string) =>
      request<unknown>(net(a.key), `${a.url}${path}`, init, "LiteLLM", "the list of models", 8000, 1);
    let skipped: string[] = [];
    try {
      const info = fromModelInfo(await read("/model/info"));
      if (info.names.length) {
        learn(a, style);
        return info.names;
      }
      skipped = info.skipped;
    } catch (e) {
      if (noAnswer(e)) throw e;
    }
    let list: unknown;
    try {
      list = await read("/v1/models");
    } catch (e) {
      if (noAnswer(e)) throw e;
      if (refused(e)) {
        if (final(a, style, e)) throw e;
        tried.push([style, e as SyncError]);
        refusal = telling(refusal, e);
      } else if ((refusal as SyncError | undefined)?.status !== 403) problem ??= e;
      continue;
    }
    try {
      const names = fromV1(list, a, skipped);
      learn(a, style);
      return names;
    } catch (e) {
      problem ??= e;
    }
  }
  rememberDenied(a, tried);
  throw problem ?? refusal;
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
  const reply = await inStyles(a, (h) =>
    request<Chat>(
      net(a.key),
      address,
      {
        method: "POST",
        headers: h,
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
    ),
  );
  const text = replyText(reply, a, address);
  return o.read ? o.read(text) : readJson(text);
}

/** One tiny chat request, to see that a model name typed by hand works. Plain text is enough for the reply. */
export async function checkModel(a: LlmAccess, model: string): Promise<void> {
  const address = `${a.url}/v1/chat/completions`;
  const reply = await inStyles(a, (h) =>
    request<Chat>(
      net(a.key),
      address,
      {
        method: "POST",
        headers: h,
        body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply OK" }] }),
      },
      "LiteLLM",
      `the model ${model}`,
      20_000,
      1,
    ),
  );
  replyText(reply, a, address);
}

/** Models like to wrap their JSON in a code block or a friendly sentence. Throws SyntaxError when there is none. */
export function readJson(text: string): unknown {
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}
