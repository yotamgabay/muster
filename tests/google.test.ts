import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

// A fake Google on 127.0.0.1: nothing here reaches the internet.
const dir = mkdtempSync(join(tmpdir(), "troop-google-"));
const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const CLIENT = "123-abc.apps.googleusercontent.com";
const SECRET = "client-secret-xyz";

let db: typeof import("@/lib/db");
let google: typeof import("@/lib/google");
let meetings: typeof import("@/lib/meetings/store");
let server: Server;
let base = "";
const hits: string[] = [];
const posts: Record<string, unknown>[] = [];
const events = new Map<string, string>();

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let s = "";
    req.on("data", (c: Buffer) => {
      s += c;
    });
    req.on("end", () => resolve(s));
  });

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await readBody(req);
    const u = new URL(req.url ?? "/", base || "http://127.0.0.1");
    hits.push(`${req.method} ${u.pathname}`);
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const auth = req.headers.authorization ?? "";
    if (u.pathname === "/token") {
      const p = new URLSearchParams(body);
      if (p.get("grant_type") === "authorization_code")
        return p.get("code") === "good"
          ? json(200, { access_token: "AT1", refresh_token: "RT1", expires_in: 3600, scope: SCOPE })
          : json(400, { error: "invalid_grant" });
      const rt = p.get("refresh_token");
      if (rt === "RT1") return json(200, { access_token: "AT2", expires_in: 3600, scope: SCOPE });
      if (rt === "RT-blocked") return json(403, { error: "admin_policy_enforced" });
      return json(400, { error: "invalid_grant" });
    }
    if (u.pathname === "/revoke") return json(200, {});
    if (u.pathname === "/calendar/v3/calendars/primary/events" && req.method === "GET") {
      if (auth !== "Bearer AT2") return json(401, { error: { code: 401, message: "Invalid Credentials" } });
      return json(200, {
        items: [
          { id: "timed", summary: "Standup", start: { dateTime: "2026-03-02T09:30:00.000Z" } },
          { id: "day", summary: "Offsite", start: { date: "2026-03-02" } },
        ],
      });
    }
    if (u.pathname === "/calendar/v3/calendars/primary/events" && req.method === "POST") {
      if (auth !== "Bearer AT2") return json(401, { error: { code: 401 } });
      const ev = JSON.parse(body) as Record<string, unknown>;
      posts.push(ev);
      const id = String(ev.id);
      if (events.has(id)) return json(409, { error: { code: 409, errors: [{ reason: "alreadyExists" }] } });
      events.set(id, `${base}/event?eid=${id}`);
      return json(200, { htmlLink: events.get(id) });
    }
    const one = u.pathname.match(/^\/calendar\/v3\/calendars\/primary\/events\/(.+)$/);
    if (one && req.method === "GET") {
      const link = events.get(one[1] ?? "");
      return link ? json(200, { htmlLink: link }) : json(404, {});
    }
    json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.MUSTER_DATA_DIR = dir;
  process.env.MUSTER_GOOGLE_URL = base;
  db = await import("@/lib/db");
  google = await import("@/lib/google");
  meetings = await import("@/lib/meetings/store");
  db.saveSettings({ googleClientId: CLIENT }, "live");
  db.setSecret("googleSecret", SECRET, "live");
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const stateOf = (url: string) => new URL(url).searchParams.get("state") ?? "";

describe("Google sign-in", () => {
  it("asks only for the events scope, with PKCE S256, the state and the loopback redirect", () => {
    const redirect = `${base}/api/google/callback`;
    const url = new URL(google.beginSignIn(CLIENT, redirect, "127.0.0.1:3000"));
    expect(url.origin + url.pathname).toBe(`${base}/o/oauth2/v2/auth`);
    expect(url.searchParams.get("scope")).toBe(SCOPE);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get("redirect_uri")).toBe(redirect);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(stateOf(url.toString())).toMatch(/^[0-9a-f]{32}$/);
  });

  it("stores nothing and calls no token endpoint for a wrong, reused or old state", async () => {
    const before = hits.length;
    expect((await google.finishSignIn("not-a-state", "good")).status).toBe("expired");
    expect(hits.length).toBe(before);
    expect(db.getSecret("googleRefresh", "live")).toBeNull();

    const state = stateOf(google.beginSignIn(CLIENT, `${base}/cb`, "127.0.0.1:3000"));
    const real = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(real + 11 * 60_000);
    expect((await google.finishSignIn(state, "good")).status).toBe("expired");
    vi.restoreAllMocks();
    expect(hits.length).toBe(before);
  });

  it("stores the tokens in the live data set for a good state, once", async () => {
    const state = stateOf(google.beginSignIn(CLIENT, `${base}/cb`, "127.0.0.1:3000"));
    const result = await google.finishSignIn(state, "good");
    expect(result).toEqual({ status: "connected", host: "127.0.0.1:3000" });
    expect(db.getSecret("googleRefresh", "live")).toBe("RT1");
    // No page or action result carries the secret or a token.
    const shown = JSON.stringify(result);
    for (const secret of [SECRET, "RT1", "AT1"]) expect(shown).not.toContain(secret);

    const before = hits.length;
    expect((await google.finishSignIn(state, "good")).status).toBe("expired");
    expect(hits.length).toBe(before);
  });
});

describe("Google calls", () => {
  it("reads the day's events, all-day first", async () => {
    db.setSecret("googleAccess", JSON.stringify({ token: "AT1", expiresAt: Date.now() + 3_600_000 }), "live");
    const list = await google.dayEvents("2026-03-02");
    expect(list.map((e) => [e.title, e.allDay])).toEqual([
      ["Offsite", true],
      ["Standup", false],
    ]);
  });

  it("refreshes an expired access token, and a 401 is retried once with a fresh one", async () => {
    db.setSecret("googleAccess", JSON.stringify({ token: "AT1", expiresAt: Date.now() - 1000 }), "live");
    await google.dayEvents("2026-03-02");
    expect(JSON.parse(db.getSecret("googleAccess", "live") ?? "{}").token).toBe("AT2");

    db.setSecret("googleAccess", JSON.stringify({ token: "AT1", expiresAt: Date.now() + 3_600_000 }), "live");
    await expect(google.dayEvents("2026-03-02")).resolves.toHaveLength(2);
    expect(JSON.parse(db.getSecret("googleAccess", "live") ?? "{}").token).toBe("AT2");
  });

  it("says sign-in expired and deletes both tokens on invalid_grant", async () => {
    db.setSecret("googleRefresh", "RT-dead", "live");
    db.setSecret("googleAccess", JSON.stringify({ token: "AT1", expiresAt: 0 }), "live");
    const err = await google.dayEvents("2026-03-02").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(google.GoogleError);
    expect((err as InstanceType<typeof google.GoogleError>).kind).toBe("expired");
    expect((err as Error).message).toBe("Google sign-in expired. Connect again in Settings.");
    expect(db.getSecret("googleRefresh", "live")).toBeNull();
    expect(db.getSecret("googleAccess", "live")).toBeNull();
  });

  it("says the company blocks the app on admin_policy_enforced", async () => {
    db.setSecret("googleRefresh", "RT-blocked", "live");
    db.setSecret("googleAccess", JSON.stringify({ token: "AT1", expiresAt: 0 }), "live");
    const err = await google.dayEvents("2026-03-02").catch((e: unknown) => e);
    expect((err as Error).message).toBe("Your company blocks this app. Ask your Google Workspace admin.");
  });

  it("says Could not reach Google when the server is gone", async () => {
    db.setSecret("googleAccess", JSON.stringify({ token: "AT2", expiresAt: Date.now() + 3_600_000 }), "live");
    const saved = process.env.MUSTER_GOOGLE_URL;
    process.env.MUSTER_GOOGLE_URL = "http://127.0.0.1:1";
    const err = await google.dayEvents("2026-03-02").catch((e: unknown) => e);
    process.env.MUSTER_GOOGLE_URL = saved;
    expect((err as InstanceType<typeof google.GoogleError>).kind).toBe("offline");
    expect((err as Error).message).toBe("Could not reach Google. Nothing was added.");
  });

  it("adds one event with no guests, and a repeat with the same id adds none", async () => {
    db.setSecret("googleAccess", JSON.stringify({ token: "AT2", expiresAt: Date.now() + 3_600_000 }), "live");
    const at = new Date(2026, 2, 5, 10, 0);
    const first = await google.insertEvent("evt-one", "Send the deck", at, 30);
    const again = await google.insertEvent("evt-one", "Send the deck", at, 30);
    expect(again).toBe(first);
    expect(events.size).toBe(1);
    const sent = posts[0] ?? {};
    expect(sent).not.toHaveProperty("attendees");
    expect(sent).not.toHaveProperty("description");
    expect(sent.start).toHaveProperty("dateTime");
    expect(sent.start).toHaveProperty("timeZone");
    expect(new Date((sent.end as { dateTime: string }).dateTime).getTime() - at.getTime()).toBe(30 * 60_000);
  });
});

describe("calendar marks", () => {
  it("keeps a point that became an event through a summary rewrite, once", () => {
    db.setMode("live");
    const d = db.db("live");
    d.prepare("INSERT INTO meeting (id, title, day, kind) VALUES (1, 'Retro', '2026-03-02', 'retro')").run();
    d.prepare(
      "INSERT INTO meeting_point (id, meetingId, kind, text, auto) VALUES (7, 1, 'todo', 'Send the deck', 1)",
    ).run();
    meetings.reserveEvent(7);
    meetings.saveEventUrl(7, `${base}/event?eid=x`, "2026-03-05 10:00");
    expect(meetings.reserveEvent(7)).toBe(meetings.pointEvent(7)?.eventId);

    meetings.finishJob("live", 1, {
      summary: "Written again",
      missed: 0,
      points: [{ kind: "todo", text: "Send the deck", voiceId: null, line: null }],
    });
    const left = meetings.listPoints(1).filter((p) => p.text === "Send the deck");
    expect(left).toHaveLength(1);
    expect(meetings.pointEvent(7)?.url).toBe(`${base}/event?eid=x`);
  });
});

describe("sample data", () => {
  it("sends nothing to Google from the calendar actions", async () => {
    db.setMode("demo");
    try {
      const cal = await import("@/app/meetings/calendar-actions");
      const before = hits.length;
      await expect(cal.calendarDay(7, "2026-03-02", "demo")).resolves.toEqual({ ok: true, message: "", events: [] });
      const added = await cal.addToCalendar(7, { title: "x", day: "2026-03-02", time: "10:00", minutes: 30 }, "demo");
      expect(added.ok).toBe(false);
      expect(hits.length).toBe(before);
    } finally {
      db.setMode("live");
    }
  });
});
