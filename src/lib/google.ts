/**
 * Google Calendar, server only. Plain fetch. Errors are fixed sentences: no token, secret or response body is ever in
 * one, and nothing is logged. Tokens live in the live data set, like the other keys.
 */
import { createHash, randomBytes } from "node:crypto";
import { addDays, fromDay } from "./dates";
import { getSecret, getSettings, saveSettings, setSecret } from "./db";
import type { SecretName } from "./types";

export const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const ORIGINS = {
  auth: "https://accounts.google.com",
  token: "https://oauth2.googleapis.com",
  revoke: "https://oauth2.googleapis.com",
  events: "https://www.googleapis.com",
} as const;
const PATHS = {
  auth: "/o/oauth2/v2/auth",
  token: "/token",
  revoke: "/revoke",
  events: "/calendar/v3/calendars/primary/events",
} as const;
/** Google's words for "your company does not allow this app". */
const BLOCKED = ["admin_policy_enforced", "org_internal"];
const TIMEOUT_MS = 15_000;
const SIGN_IN_MS = 10 * 60_000;

export type GoogleFailure = "expired" | "blocked" | "failed" | "offline" | "notEnabled";
export class GoogleError extends Error {
  constructor(
    readonly kind: GoogleFailure,
    message: string,
  ) {
    super(message);
  }
}
const SENTENCE = {
  expired: "Google sign-in expired. Connect again in Settings.",
  blocked: "Your company blocks this app. Ask your Google Workspace admin.",
  notEnabled: "Turn on the Google Calendar API in your Google project.",
  offline: "Could not reach Google.",
  failed: "Google did not accept the request.",
} as const;

/** Where a call goes. MUSTER_GOOGLE_URL replaces every Google address, but only for a fake server on this computer. */
function endpoint(name: keyof typeof PATHS): string {
  const fake = process.env.MUSTER_GOOGLE_URL;
  const base = fake?.startsWith("http://127.0.0.1:") ? fake.replace(/\/+$/, "") : ORIGINS[name];
  return base + PATHS[name];
}

/* Sign-in: PKCE, with the state and verifier held here until the callback comes back. */
interface Pending {
  verifier: string;
  clientId: string;
  redirectUri: string;
  host: string;
  expires: number;
}
const PENDING_KEY = "__troopGoogleSignIns";
const pending = (): Map<string, Pending> => {
  const g = globalThis as typeof globalThis & { [PENDING_KEY]?: Map<string, Pending> };
  g[PENDING_KEY] ??= new Map();
  return g[PENDING_KEY];
};
const base64url = (b: Buffer) => b.toString("base64url");

/** The Google page to open. The state is single use and lapses after ten minutes. */
export function beginSignIn(clientId: string, redirectUri: string, host: string): string {
  const now = Date.now();
  for (const [k, v] of pending()) if (v.expires < now) pending().delete(k);
  const state = randomBytes(16).toString("hex");
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  pending().set(state, { verifier, clientId, redirectUri, host, expires: now + SIGN_IN_MS });
  const u = new URL(endpoint("auth"));
  u.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return u.toString();
}

export type SignInStatus = "connected" | "cancelled" | "expired" | "blocked" | "failed";
/**
 * Finishes a sign-in. Returns the word the callback page redirects with. A wrong, reused or old state stores nothing
 * and calls no token endpoint. `code` null means Google sent `error` instead of a code: the lead refused on its page
 * (access_denied), or the company blocks the app; any other word is a failure.
 */
export async function finishSignIn(
  state: string,
  code: string | null,
  error = "",
): Promise<{ status: SignInStatus; host: string }> {
  const p = pending().get(state);
  pending().delete(state); // single use, whatever happens next
  if (!p || p.expires < Date.now()) return { status: "expired", host: "" };
  if (code === null) {
    const status: SignInStatus =
      error === "access_denied" ? "cancelled" : BLOCKED.includes(error) ? "blocked" : "failed";
    return { status, host: p.host };
  }
  try {
    const t = await tokenCall({
      grant_type: "authorization_code",
      code,
      code_verifier: p.verifier,
      redirect_uri: p.redirectUri,
      client_id: p.clientId,
      client_secret: credentials().client_secret,
    });
    const scopes = String(t.scope ?? "").split(" ");
    if (typeof t.refresh_token !== "string" || !scopes.includes(SCOPE)) return { status: "failed", host: p.host };
    save("googleRefresh", t.refresh_token);
    storeAccess(t);
    saveSettings({ googleExpired: false }, "live");
    return { status: "connected", host: p.host };
  } catch (e) {
    const kind = e instanceof GoogleError ? e.kind : "failed";
    return { status: kind === "expired" || kind === "blocked" ? kind : "failed", host: p.host };
  }
}

/* Tokens */
const save = (name: SecretName, value: string) => setSecret(name, value, "live");
function storeAccess(t: Record<string, unknown>) {
  const token = String(t.access_token ?? "");
  if (!token) throw new GoogleError("failed", SENTENCE.failed);
  const expiresAt = Date.now() + Number(t.expires_in ?? 3600) * 1000;
  save("googleAccess", JSON.stringify({ token, expiresAt }));
  return token;
}
function credentials(): { client_id: string; client_secret: string } {
  const s = getSettings("live");
  const secret = getSecret("googleSecret", "live");
  if (!s.googleClientId || !secret) throw new GoogleError("failed", SENTENCE.failed);
  return { client_id: s.googleClientId, client_secret: secret };
}

/** A fresh access token: the saved one while it has over a minute left, else refreshed. */
export async function accessToken(force = false): Promise<string> {
  const saved = getSecret("googleAccess", "live");
  if (!force && saved) {
    const a = JSON.parse(saved) as { token: string; expiresAt: number };
    if (a.expiresAt - Date.now() > 60_000) return a.token;
  }
  const refresh = getSecret("googleRefresh", "live");
  if (!refresh) {
    // Never signed in, or a sign-in that Google ended: the page says which.
    const ended = !!getSettings("live").googleExpired;
    throw ended
      ? new GoogleError("expired", SENTENCE.expired)
      : new GoogleError("failed", "Connect Google Calendar in Settings first.");
  }
  try {
    const t = await tokenCall({
      grant_type: "refresh_token",
      refresh_token: refresh,
      ...credentials(),
    });
    return storeAccess(t);
  } catch (e) {
    // Sign-in is over: the two tokens go, and the page says so.
    if (e instanceof GoogleError && e.kind === "expired") {
      setSecret("googleRefresh", null, "live");
      setSecret("googleAccess", null, "live");
      saveSettings({ googleExpired: true }, "live");
    }
    throw e;
  }
}

/* HTTP */
type Reply = { status: number; body: Record<string, unknown> };
/** A reply is read whole; an unreachable Google is "offline", whatever the cause. */
async function send(target: string, init: RequestInit): Promise<Reply> {
  let status = 0;
  let body: Record<string, unknown> = {};
  try {
    const res = await fetch(target, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    status = res.status;
    const text = await res.text();
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = {};
    }
  } catch {
    throw new GoogleError("offline", SENTENCE.offline);
  }
  return { status, body };
}
/** Error reasons, whichever shape Google uses: OAuth's string or the API's list. */
function reasons(body: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof body.error === "string") out.push(body.error);
  const e = body.error as { errors?: { reason?: string }[]; details?: { reason?: string }[] } | undefined;
  for (const x of [...(e?.errors ?? []), ...(e?.details ?? [])]) if (x.reason) out.push(x.reason);
  return out;
}
function failure(r: Reply): GoogleError {
  const why = reasons(r.body);
  if (why.includes("invalid_grant")) return new GoogleError("expired", SENTENCE.expired);
  if (why.some((w) => BLOCKED.includes(w))) return new GoogleError("blocked", SENTENCE.blocked);
  if (why.includes("accessNotConfigured")) return new GoogleError("notEnabled", SENTENCE.notEnabled);
  return new GoogleError("failed", SENTENCE.failed);
}
async function tokenCall(params: Record<string, string>): Promise<Record<string, unknown>> {
  const r = await send(endpoint("token"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  if (r.status >= 200 && r.status < 300) return r.body;
  throw failure(r);
}
/** A Calendar call with a fresh token. One retry after a 401; `ok` lists statuses the caller reads itself. */
async function api(method: "GET" | "POST", target: string, body?: unknown, ok: number[] = []): Promise<Reply> {
  const call = async (token: string) =>
    send(target, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let r = await call(await accessToken());
  if (r.status === 401) r = await call(await accessToken(true));
  if ((r.status >= 200 && r.status < 300) || ok.includes(r.status)) return r;
  throw failure(r);
}

/* Calendar */
export interface DayEvent {
  id: string;
  title: string;
  allDay: boolean;
  /** HH:MM on this computer's clock; "" for an all-day event. */
  time: string;
  /** The names of the others invited, without rooms. Left out when there are none. */
  people?: string[];
}
/** The day's events on the primary calendar, all-day ones first. Max 100. */
export async function dayEvents(day: string): Promise<DayEvent[]> {
  const q = new URLSearchParams({
    timeMin: fromDay(day).toISOString(),
    timeMax: fromDay(addDays(day, 1)).toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "100",
  });
  const r = await api("GET", `${endpoint("events")}?${q}`);
  const items = Array.isArray(r.body.items) ? (r.body.items as Record<string, unknown>[]) : [];
  const out = items.map((e): DayEvent => {
    const start = (e.start ?? {}) as { date?: string; dateTime?: string };
    const at = start.dateTime ? new Date(start.dateTime) : null;
    const time = at ? `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` : "";
    const invited = Array.isArray(e.attendees)
      ? (e.attendees as { displayName?: string; self?: boolean; resource?: boolean }[])
      : [];
    const people = invited.flatMap((a) => (!a.self && !a.resource && a.displayName ? [a.displayName] : []));
    return {
      id: String(e.id ?? ""),
      title: String(e.summary ?? ""),
      allDay: !at,
      time,
      ...(people.length > 0 && { people }),
    };
  });
  return out.sort((a, b) => Number(b.allDay) - Number(a.allDay));
}

/** Adds one event under the id reserved for it. A repeat with the same id (a lost reply) gives back that event, as Google kept it. */
export async function insertEvent(
  eventId: string,
  title: string,
  start: Date,
  minutes: number,
): Promise<{ url: string; at: string }> {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const end = new Date(start.getTime() + minutes * 60_000);
  const event = {
    id: eventId,
    summary: title,
    start: { dateTime: start.toISOString(), timeZone: zone },
    end: { dateTime: end.toISOString(), timeZone: zone },
  };
  let r = await api("POST", endpoint("events"), event, [409]);
  let when = start;
  if (r.status === 409) {
    // The time the event has now, which may differ from the one asked for: the mark must show that one.
    r = await api("GET", `${endpoint("events")}/${eventId}`);
    const kept = (r.body.start ?? {}) as { dateTime?: unknown };
    when = new Date(String(kept.dateTime ?? ""));
    if (Number.isNaN(when.getTime())) throw new GoogleError("failed", SENTENCE.failed);
  }
  const link = String(r.body.htmlLink ?? "");
  // Only the https address Google gives, or the fake server's on this computer.
  if (!/^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/.test(link)) throw new GoogleError("failed", SENTENCE.failed);
  const p = (n: number) => String(n).padStart(2, "0");
  const at = `${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())} ${p(when.getHours())}:${p(when.getMinutes())}`;
  return { url: link, at };
}

/** Best effort: a Google that cannot be reached does not keep the lead from disconnecting. */
export async function revoke(): Promise<void> {
  const token = getSecret("googleRefresh", "live") ?? getSecret("googleAccess", "live");
  if (!token) return;
  const value = token.startsWith("{") ? (JSON.parse(token) as { token: string }).token : token;
  try {
    await send(endpoint("revoke"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: value }),
    });
  } catch {
    // Nothing to do: the local tokens are deleted all the same.
  }
}
