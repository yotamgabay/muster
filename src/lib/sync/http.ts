/** Shared transport for every service. Errors carry messages that are safe to show: never a token, never a response body. */
export class SyncError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "SyncError";
  }
}

export interface Net {
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
  /** Advice that depends on how we are connected. */
  hints?: { unreachable?: string; rejected?: string; sso?: string; certificate?: string };
  /** The key of a LiteLLM server: it is hidden from anything shown from the server's reply. */
  secret?: string;
}

const CERT_ERROR = /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)/;
/** How GitHub words a secondary rate limit, in a response body. */
export const SECONDARY_LIMIT = /secondary rate limit|abuse detection/i;

const TRIES = 4;
const TIMEOUT_MS = 30_000;
const MAX_WAIT_MS = 60_000;
const SAID_MAX = 400;
const NO_STATUS = "no HTTP status";
const WEB_TIP = "Check the address, and your VPN if your company uses one. A sign-in page is often the reason.";

/** Seconds or an HTTP date, else x-ratelimit-reset (GitHub) once the budget is spent. */
function retryAfterMs(h: Headers): number | null {
  const ra = h.get("retry-after");
  if (ra !== null) {
    const ms = /^\d+$/.test(ra.trim()) ? Number(ra) * 1000 : Date.parse(ra) - Date.now();
    if (Number.isFinite(ms)) return Math.max(0, ms);
  }
  if (h.get("x-ratelimit-remaining") === "0")
    return Math.max(0, Number(h.get("x-ratelimit-reset")) * 1000 - Date.now());
  return null;
}

/**
 * What the server said, safe to show: the key, Bearer tokens, sk- keys and key hashes are hidden, and only the
 * start is kept.
 */
export function shown(text: string, secret = ""): string {
  let s = text.replace(/\s+/g, " ").trim();
  if (secret) s = s.split(secret).join("[key hidden]");
  s = s
    .replace(/Bearer\s+\S+/gi, "Bearer [hidden]")
    .replace(/\bsk-[\w-]+/g, "[hidden]")
    .replace(/\b[0-9a-f]{32,}\b/gi, "[hidden]");
  return s.length > SAID_MAX ? `${s.slice(0, SAID_MAX)}…` : s;
}

/**
 * A LiteLLM failure, as one string: a plain first sentence, a blank line, then the facts and what to try. The
 * Settings, summary and Ask Shlomi screens split it there, so the sentence shows and the facts sit under Details.
 */
export function liteError(
  sentence: string,
  f: { address: string; status: string; said?: string; tip: string },
): SyncError {
  const lines = [`Address: ${f.address}`, `Status: ${f.status}`];
  if (f.said) lines.push(`Server said: ${f.said}`);
  lines.push(`Try: ${f.tip}`);
  return new SyncError(`${sentence}\n\n${lines.join("\n")}`, /^\d+$/.test(f.status) ? Number(f.status) : undefined);
}

/** A LiteLLM answer that came back with a status that is not a success. */
function liteStatus(res: Response, url: string, net: Net, body: string, limited: boolean): SyncError {
  const s = res.status;
  const facts = { address: url, status: String(s) };
  if (s >= 300 && s < 400)
    return liteError("LiteLLM sent the request somewhere else, so no answer was read.", {
      ...facts,
      said: shown(`Redirects to ${res.headers.get("location") ?? "another address"}`, net.secret),
      tip: WEB_TIP,
    });
  const said = shown(body, net.secret);
  if (limited || s === 429)
    return liteError("LiteLLM is rate limiting requests.", { ...facts, said, tip: "Try again in a few minutes." });
  // A chat request that the server refuses is most often a model name it does not have.
  if ((s === 400 || s === 404) && url.endsWith("/chat/completions"))
    return liteError("LiteLLM did not accept this request.", {
      ...facts,
      said,
      tip: "Check the model name, exactly as LiteLLM lists it. If it is right, check the address in Settings.",
    });
  if (s === 401)
    return liteError("LiteLLM rejected the key.", {
      ...facts,
      said,
      tip: "Check the key in Settings. It may have expired.",
    });
  if (s === 403)
    return liteError("LiteLLM refused this request.", {
      ...facts,
      said,
      tip: "Check the key in Settings, and that your team may use this model.",
    });
  if (s === 404)
    return liteError("LiteLLM has nothing at this address.", {
      ...facts,
      said,
      tip: "Check the address in Settings, such as https://litellm.yourcompany.com.",
    });
  if (s >= 500)
    return liteError("LiteLLM failed on its side.", { ...facts, said, tip: "Ask whoever runs the LiteLLM server." });
  return liteError("LiteLLM returned an error.", {
    ...facts,
    said,
    tip: "Check the address and the key in Settings. The server's text says what it refused.",
  });
}

/** A 2xx answer that is not JSON (a login page, a proxy page) fails at once: asking again gives the same page. */
async function liteJson<T>(res: Response, url: string, net: Net): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw liteError("LiteLLM answered, but not with data.", {
      address: url,
      status: String(res.status),
      said: shown(text, net.secret),
      tip: WEB_TIP,
    });
  }
}

/** A Jira or GitHub 2xx answer that is not JSON (a sign-in page) fails at once, without the page's text. */
async function serviceJson<T>(res: Response, service: string, what: string): Promise<T> {
  const text = await res.text();
  // Nothing is not a page: gh prints only the headers when the connection drops, so request() tries again.
  if (!text.trim()) throw new Error("empty reply");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new SyncError(
      `${service} answered with a page instead of data while reading ${what}. Check the address or sign-in.`,
      res.status,
    );
  }
}

/**
 * Fetches JSON with a timeout, retrying 429, 5xx, rate-limit 403 and network failures a few times.
 * A secondary-limit 403 (named only in its body, with no retry-after) is not retried: GitHub asks for a minute or more.
 * A request that timed out is not retried either: a server that stops answering would hold the caller for every try.
 * `what` names the thing being read, for error messages. `tries` caps the attempts (default 4).
 * Redirects are reported, never followed, for every service. LiteLLM errors say the address, the status, the server's
 * text and what to try.
 */
export async function request<T>(
  net: Net,
  url: string,
  init: RequestInit,
  service: "Jira" | "GitHub" | "LiteLLM",
  what: string,
  timeout = TIMEOUT_MS,
  tries = TRIES,
): Promise<T> {
  const sleep = net.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const lite = service === "LiteLLM";
  for (let attempt = 1; ; attempt++) {
    const backoff = 500 * 2 ** (attempt - 1);
    let res: Response;
    try {
      // redirect "manual": credentials go only to the validated host; a redirect is reported, never followed.
      res = await net.fetch(url, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(init.signal ? [init.signal] : [])]),
      });
      if (res.ok) return lite ? await liteJson<T>(res, url, net) : await serviceJson<T>(res, service, what);
    } catch (e) {
      if (e instanceof SyncError) throw e;
      init.signal?.throwIfAborted();
      const code = String((e as { cause?: { code?: unknown } } | null)?.cause?.code ?? "");
      if (net.hints?.certificate && CERT_ERROR.test(code))
        throw lite
          ? liteError("Could not reach LiteLLM.", { address: url, status: NO_STATUS, tip: net.hints.certificate })
          : new SyncError(net.hints.certificate);
      const timedOut = (e as { name?: unknown } | null)?.name === "TimeoutError";
      if (timedOut || attempt >= tries) {
        if (timedOut && url.endsWith("/chat/completions"))
          throw liteError("The model took too long to answer.", {
            address: url,
            status: NO_STATUS,
            tip: "Try again, or choose a faster model. If it keeps happening, ask whoever runs the LiteLLM server.",
          });
        if (lite)
          throw liteError("Could not reach LiteLLM.", {
            address: url,
            status: NO_STATUS,
            tip: timedOut
              ? "It did not answer in time. Check the address, and that the server is running, then try again."
              : (net.hints?.unreachable ?? "Check the address and try again."),
          });
        throw new SyncError(
          `Could not reach ${service} while reading ${what}. ${net.hints?.unreachable ?? "Check your network and try again."}`,
        );
      }
      await sleep(backoff);
      continue;
    }
    const wait = retryAfterMs(res.headers);
    let body: string | undefined;
    const bodyText = async () => (body ??= await res.text().catch(() => ""));
    const secondary = res.status === 403 && wait === null && SECONDARY_LIMIT.test(await bodyText());
    const limited = res.status === 429 || (res.status === 403 && wait !== null) || secondary;
    if (((limited && !secondary) || res.status >= 500) && attempt < tries && (wait ?? 0) <= MAX_WAIT_MS) {
      await sleep(wait ?? backoff);
      continue;
    }
    if (lite) throw liteStatus(res, url, net, await bodyText(), limited && !secondary);
    if (res.status >= 300 && res.status < 400)
      throw new SyncError(
        `${service} sent the request somewhere else while reading ${what}. Check the address or sign-in.`,
        res.status,
      );
    if (limited) throw new SyncError(`${service} rate limit reached while reading ${what}. Try again later.`, 429);
    if (res.status === 403 && net.hints?.sso && res.headers.get("x-github-sso")?.startsWith("required"))
      throw new SyncError(net.hints.sso, 403);
    if (res.status === 401)
      throw new SyncError(
        net.hints?.rejected ??
          `${service} rejected the token. Check it has not expired${service === "Jira" ? " and matches the email" : ""}.`,
        401,
      );
    if (res.status === 403 || res.status === 404)
      throw new SyncError(`No access to ${what} in ${service}. Check the name and your permissions.`, res.status);
    throw new SyncError(`${service} returned an error (${res.status}) while reading ${what}.`, res.status);
  }
}

/** Tokens go into headers, so anything outside visible ASCII is refused up front. */
export const isToken = (v: string) => /^[\x21-\x7e]{8,1000}$/.test(v);
