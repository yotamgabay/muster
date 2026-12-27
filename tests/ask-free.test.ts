import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

type Seen = { url: string; auth: string | undefined; body: Record<string, unknown> | null };
const dir = mkdtempSync(join(tmpdir(), "muster-ask-free-"));
let server: Server;
let base = "";
let seen: Seen[] = [];
let reply = { status: 200, content: "" };
let models = ["team/chat", "text-embedding-3"];
let hang = false;
let db: typeof import("@/lib/db");
let free: typeof import("@/lib/ask-free");

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    seen.push({ url: req.url ?? "", auth: req.headers.authorization, body });
    if (req.url === "/model/info") return res.writeHead(404).end("{}");
    if (req.url === "/v1/models") {
      if (req.headers.authorization !== "Bearer secret-key") return res.writeHead(401).end("{}");
      return res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
    }
    if (hang) return; // Never answers: the caller's timeout must end the wait.
    if (reply.status !== 200) return res.writeHead(reply.status).end("{}");
    res.end(JSON.stringify({ choices: [{ message: { content: reply.content } }] }));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  free = await import("@/lib/ask-free");
  db.setMode("live");
  db.setSecret("llmKey", "secret-key");
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  seen = [];
  reply = { status: 200, content: "" };
  models = ["team/chat", "text-embedding-3"];
  hang = false;
  db.setMode("live");
  db.saveSettings({ llmUrl: base, summaryModel: "litellm:team/chat" });
});

const team = [
  { id: 1, name: "Ana Levi", active: true },
  { id: 2, name: "Dana Cohen", active: true },
  { id: 3, name: "Old One", active: false },
];
const says = (content: string) => {
  reply = { status: 200, content };
};
const ask = (sentence: string, members = team, timeoutMs?: number) => free.freeQuery(sentence, members, timeoutMs);
const chatCalls = () => seen.filter((s) => s.url === "/v1/chat/completions");
const ok = { who: "team", what: "work", period: "d5", filter: "all", view: "list" };

describe("the answer is checked strictly", () => {
  it("turns a Hebrew sentence into chips, with names mapped to ids", async () => {
    says(JSON.stringify({ who: ["Ana Levi"], what: "work", period: "d10", filter: "all", view: "list" }));
    expect(await ask("מה עשתה אנה ב-10 ימים האחרונים")).toEqual({
      kind: "chips",
      chips: { who: [1], what: "work", period: "d10", filter: "all", view: "list" },
    });
  });

  it("turns a mixed sentence into chips, and keeps the whole team when asked", async () => {
    says(JSON.stringify({ who: ["Dana Cohen"], what: "tickets", period: "today", filter: "blocked", view: "list" }));
    expect(await ask("what is blocked for דנה")).toEqual({
      kind: "chips",
      chips: { who: [2], what: "tickets", period: "today", filter: "blocked", view: "list" },
    });
    says(JSON.stringify(ok));
    expect(await ask("what happened this week")).toEqual({ kind: "chips", chips: { ...ok, who: "team" } });
  });

  it("accepts the JSON inside one code block", async () => {
    says(`\`\`\`json\n${JSON.stringify(ok)}\n\`\`\``);
    expect(await ask("how is the team")).toEqual({ kind: "chips", chips: { ...ok, who: "team" } });
  });

  it.each([
    ["an extra key", JSON.stringify({ ...ok, extra: 1 })],
    ["a missing key", JSON.stringify({ who: "team", what: "work", period: "d5", filter: "all" })],
    ["an unknown name", JSON.stringify({ ...ok, who: ["Nobody"] })],
    ["an inactive name", JSON.stringify({ ...ok, who: ["Old One"] })],
    ["a bad enum", JSON.stringify({ ...ok, what: "delete" })],
    ["a filter the subject does not have", JSON.stringify({ ...ok, what: "presence", filter: "blocked" })],
    ["a view the subject does not have", JSON.stringify({ ...ok, what: "meetings", view: "chart" })],
    ["prose around the JSON", `Sure! ${JSON.stringify(ok)} Hope that helps.`],
    ["an array", JSON.stringify([ok])],
    ["text that is not JSON", "I cannot help with that."],
    ["the cannot answer", '{"cannot":true}'],
  ])("refuses %s", async (_, content) => {
    says(content);
    expect(await ask("something")).toMatchObject({ kind: "cannot", part: "something" });
  });

  it("refuses a name that two active members share", async () => {
    const twins = [
      { id: 1, name: "Dana Cohen", active: true },
      { id: 2, name: "Dana Cohen", active: true },
    ];
    says(JSON.stringify({ ...ok, who: ["Dana Cohen"] }));
    expect(await ask("what did Dana do", twins)).toMatchObject({ kind: "cannot" });
  });
});

describe("ranges, sorts and what the model cannot answer", () => {
  const range = { from: "2026-09-01", to: null };

  it("accepts a range and a sort, and a reply without them", async () => {
    says(
      JSON.stringify({
        who: ["Ana Levi"],
        what: "work",
        period: range,
        filter: "all",
        view: "list",
        sort: "longest",
        limit: 1,
      }),
    );
    expect(await ask("what is Ana's longest task from September until now")).toEqual({
      kind: "chips",
      chips: { who: [1], what: "work", period: range, filter: "all", view: "list", sort: "longest", limit: 1 },
    });
    says(JSON.stringify({ ...ok, period: { from: "2026-09-01", to: "2026-10-31" } }));
    expect(await ask("from September to October")).toEqual({
      kind: "chips",
      chips: { ...ok, who: "team", period: { from: "2026-09-01", to: "2026-10-31" } },
    });
  });

  it("reads someone's as the team", async () => {
    says(
      JSON.stringify({
        who: "team",
        what: "work",
        period: range,
        filter: "all",
        view: "list",
        sort: "longest",
        limit: 1,
      }),
    );
    expect(await ask("what is someone's longest task from September until now")).toMatchObject({
      kind: "chips",
      chips: { who: "team", sort: "longest", limit: 1, period: range },
    });
  });

  it.each([
    ["a day that does not exist", { ...ok, period: { from: "2026-02-30", to: null } }],
    ["a start after its end", { ...ok, period: { from: "2026-09-02", to: "2026-09-01" } }],
    ["an unknown sort", { ...ok, sort: "fastest" }],
    ["a limit of 0", { ...ok, sort: "longest", limit: 0 }],
    ["a sort for presence", { ...ok, what: "presence", view: "list", sort: "longest" }],
  ])("refuses %s", async (_, content) => {
    says(JSON.stringify(content));
    expect(await ask("something")).toMatchObject({ kind: "cannot" });
  });

  it("reads the range and sort directly, and null for the bad ones", () => {
    const good = { who: "team", what: "work", period: range, filter: "all", view: "list", sort: "oldest", limit: 5 };
    expect(free.readFree(JSON.stringify(good), team)).toEqual({ ...good, who: "team" });
    expect(free.readFree(JSON.stringify({ ...good, limit: null, sort: null }), team)).toEqual({
      ...good,
      who: "team",
      sort: null,
      limit: null,
    });
    expect(free.readFree(JSON.stringify({ ...good, sort: "fastest" }), team)).toBeNull();
    expect(free.readFree(JSON.stringify({ ...good, limit: 0 }), team)).toBeNull();
    expect(free.readFree(JSON.stringify({ ...good, period: { from: "2026-02-30", to: null } }), team)).toBeNull();
    const backwards = { ...good, period: { from: "2026-09-02", to: "2026-09-01" } };
    expect(free.readFree(JSON.stringify(backwards), team)).toBeNull();
  });

  it("gives the part and a question the rules understand, when the model gives them", async () => {
    says(JSON.stringify({ cannot: true, part: "quarterly", try: "what is the longest task" }));
    expect(await ask("Ana reviews quarterly")).toEqual({
      kind: "cannot",
      part: "quarterly",
      suggestion: "what is the longest task",
    });
  });

  it("keeps the plain rules' part and question when the model's question is not one they understand", async () => {
    says(JSON.stringify({ cannot: true, part: "quarterly", try: "tell me a joke" }));
    expect(await ask("Ana reviews quarterly")).toEqual({
      kind: "cannot",
      part: "reviews quarterly",
      suggestion: "what is Ana Levi's work",
    });
  });

  it("names ranking people as the part, with the longest task as the question", async () => {
    says('{"cannot":true}');
    expect(await ask("who is the slowest")).toEqual({
      kind: "cannot",
      part: "who",
      suggestion: "the longest task",
    });
  });
});

describe("what is sent", () => {
  it("sends only the model and the messages, with the sentence and the active names", async () => {
    says(JSON.stringify(ok));
    await ask("מה חסום", team);
    const [call] = chatCalls();
    expect(Object.keys(call?.body ?? {}).sort()).toEqual(["messages", "model"]);
    expect(call?.body?.model).toBe("team/chat");
    const messages = (call?.body?.messages ?? []) as { role: string; content: string }[];
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    const user = JSON.parse(messages[1]?.content ?? "");
    expect(user).toEqual({
      sentence: "מה חסום",
      members: ["Ana Levi", "Dana Cohen"],
      today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(JSON.stringify(call?.body)).not.toContain("Old One");
  });

  it("tells the model that sideBySide is only for subjects that have it", async () => {
    says(JSON.stringify(ok));
    await ask("מה חסום", team);
    const messages = (chatCalls()[0]?.body?.messages ?? []) as { role: string; content: string }[];
    const system = messages[0]?.content ?? "";
    expect(system).toContain("when the subject has that view");
    expect(system).toContain("For meetings: filters all; views list, timeline.");
  });

  it("tells the model that open means unfinished work, and refuses it for every other subject", async () => {
    says(JSON.stringify(ok));
    await ask("what does Ana have open", team);
    const messages = (chatCalls()[0]?.body?.messages ?? []) as { role: string; content: string }[];
    const system = messages[0]?.content ?? "";
    expect(system).toContain('"all" includes finished work');
    expect(system).toContain('asks for open or unfinished work: if what is pulls or tasks use filter "inProgress"');
    expect(system).toContain('for any other subject reply {"cannot":true}');
    // Every period in the list is allowed now: the prompt does not refuse a period for being outside it.
    expect(system).not.toContain("not in the list");
  });

  it("uses a saved LiteLLM model without listing the models", async () => {
    db.saveSettings({ summaryModel: "litellm:other/chat" });
    says(JSON.stringify(ok));
    await ask("how is the team");
    expect(seen.some((s) => s.url === "/v1/models")).toBe(false);
    expect(chatCalls()[0]?.body?.model).toBe("other/chat");
  });

  it.each(["", "ollama:small:4b"])("uses the first chat model when the saved model is %j", async (saved) => {
    db.saveSettings({ summaryModel: saved });
    says(JSON.stringify(ok));
    await ask("how is the team");
    expect(seen.some((s) => s.url === "/v1/models" && s.auth === "Bearer secret-key")).toBe(true);
    expect(chatCalls()[0]?.body?.model).toBe("team/chat");
  });

  it("says so when the key lists no chat model", async () => {
    db.saveSettings({ summaryModel: "" });
    models = ["text-embedding-3"];
    const r = await ask("how is the team");
    expect(r).toMatchObject({ kind: "failed", message: expect.stringContaining("none of them writes text.") });
    expect(chatCalls()).toHaveLength(0);
  });
});

describe("no model", () => {
  it("says so without a LiteLLM address, and sends nothing", async () => {
    db.saveSettings({ llmUrl: "" });
    expect(await ask("how is the team")).toMatchObject({ kind: "noModel" });
    expect(seen).toHaveLength(0);
  });

  it("says so in sample mode, and sends nothing", async () => {
    db.setMode("demo");
    expect(await ask("how is the team")).toMatchObject({ kind: "noModel" });
    expect(seen).toHaveLength(0);
  });
});

describe("failures say what happened, never the key or the answer", () => {
  it("reports a refused key", async () => {
    reply = { status: 401, content: "" };
    const r = await ask("how is the team");
    expect(r).toMatchObject({
      kind: "failed",
      message: expect.stringMatching(/^LiteLLM rejected the key\.\n\nAddress: /),
    });
    expect(JSON.stringify(r)).not.toContain("secret-key");
  });

  it("reports a server error", { timeout: 15_000 }, async () => {
    reply = { status: 500, content: "" };
    expect(await ask("how is the team")).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("LiteLLM failed on its side.\n\nAddress: "),
    });
  });

  it("reports a server that never answers", async () => {
    hang = true;
    try {
      expect(await ask("how is the team", team, 300)).toMatchObject({
        kind: "failed",
        message: expect.stringMatching(/^LiteLLM took too long to answer\.\n\nAddress: /),
      });
    } finally {
      hang = false;
    }
  });
});

describe("the POST route", () => {
  const ORIGIN = "http://localhost:4747";
  let memberId = 0;

  beforeAll(() => {
    memberId = db.saveMember({
      name: "Ana Levi",
      role: "Developer",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
  });

  /** Calls POST /api/ask. The Origin is this computer's unless `origin` says otherwise; `null` sends none. */
  async function post(body: unknown, origin: string | null = ORIGIN) {
    const headers = new Headers({ host: "localhost:4747", "content-type": "application/json" });
    if (origin !== null) headers.set("origin", origin);
    const { POST } = await import("@/app/api/ask/route");
    const res = await POST(
      new Request("http://localhost:4747/api/ask", {
        method: "POST",
        headers,
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it.each([null, "http://evil.example:4747"])("refuses the origin %j with 403, before LiteLLM is asked", async (o) => {
    const r = await post({ sentence: "how is the team" }, o);
    expect(r.status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it.each([
    ["an empty object", {}],
    ["a blank sentence", { sentence: "   " }],
    ["a sentence over 500 characters", { sentence: "a".repeat(501) }],
    ["an extra field", { sentence: "how is the team", extra: 1 }],
    ["a sentence that is not text", { sentence: 5 }],
    ["text that is not JSON", "not json"],
  ])("refuses %s with 400, before LiteLLM is asked", async (_, body) => {
    const r = await post(body);
    expect(r.status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it("answers a valid sentence with chips, names mapped to ids", async () => {
    says(JSON.stringify({ who: ["Ana Levi"], what: "work", period: "d5", filter: "all", view: "list" }));
    const r = await post({ sentence: "  what is Ana doing  " });
    expect(r).toEqual({
      status: 200,
      body: { kind: "chips", chips: { who: [memberId], what: "work", period: "d5", filter: "all", view: "list" } },
    });
    const messages = (chatCalls()[0]?.body?.messages ?? []) as { content: string }[];
    expect(JSON.parse(messages[1]?.content ?? "").sentence).toBe("what is Ana doing");
  });

  it("answers a refusal with the part and the question that works", async () => {
    says('{"cannot":true}');
    const r = await post({ sentence: "who is the slowest" });
    expect(r).toEqual({ status: 200, body: { kind: "cannot", part: "who", suggestion: "the longest task" } });
  });
});
