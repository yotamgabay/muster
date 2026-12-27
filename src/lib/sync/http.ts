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
}

const CERT_ERROR = /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)/;
/** How GitHub words a secondary rate limit, in a response body. */
export const SECONDARY_LIMIT = /secondary rate limit|abuse detection/i;

const TRIES = 4;
const TIMEOUT_MS = 30_000;
const MAX_WAIT_MS = 60_000;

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
 * Fetches JSON with a timeout, retrying 429, 5xx, rate-limit 403 and network failures a few times.
 * A secondary-limit 403 (named only in its body, with no retry-after) is not retried: GitHub asks for a minute or more.
 * A LiteLLM request that timed out is not retried either: a server that stops answering would hold the caller for every try.
 * `what` names the thing being read, for error messages. `tries` caps the attempts (default 4).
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
  for (let attempt = 1; ; attempt++) {
    const backoff = 500 * 2 ** (attempt - 1);
    let res: Response;
    try {
      // redirect "error": credentials are only ever sent to the host we validated.
      res = await net.fetch(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(init.signal ? [init.signal] : [])]),
      });
      if (res.ok) return (await res.json()) as T;
    } catch (e) {
      if (e instanceof SyncError) throw e;
      init.signal?.throwIfAborted();
      const code = String((e as { cause?: { code?: unknown } } | null)?.cause?.code ?? "");
      if (net.hints?.certificate && CERT_ERROR.test(code)) throw new SyncError(net.hints.certificate);
      const timedOut = service === "LiteLLM" && (e as { name?: unknown } | null)?.name === "TimeoutError";
      if (timedOut || attempt >= tries)
        throw new SyncError(
          `Could not reach ${service} while reading ${what}. ${net.hints?.unreachable ?? "Check your network and try again."}`,
        );
      await sleep(backoff);
      continue;
    }
    const wait = retryAfterMs(res.headers);
    const secondary = res.status === 403 && wait === null && SECONDARY_LIMIT.test(await res.text().catch(() => ""));
    const limited = res.status === 429 || (res.status === 403 && wait !== null) || secondary;
    if (((limited && !secondary) || res.status >= 500) && attempt < tries && (wait ?? 0) <= MAX_WAIT_MS) {
      await sleep(wait ?? backoff);
      continue;
    }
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
