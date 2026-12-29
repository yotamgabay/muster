import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

type Reply = { status: number; body: string; headers?: Record<string, string> } | "hang";
const KEY = "sk-test-key-0123456789abcdef";
const KEY_HASH = createHash("sha256").update(KEY).digest("hex");
const dir = mkdtempSync(join(tmpdir(), "muster-litellm-errors-"));
const ORIGIN = "http://localhost:4747";
const OK_MODELS = JSON.stringify({ data: [{ id: "team/chat" }] });
const OK_CHAT = JSON.stringify({ choices: [{ message: { content: '{"who":"team"}' } }] });

let server: Server;
let ollama: Server;
let base = "";
let routes: Record<string, Reply> = {};
let hits: string[] = [];
let db: typeof import("@/lib/db");
let check: typeof import("@/app/settings/check");
let asked: typeof import("@/lib/ask-chat");
let GET: typeof import("@/app/api/models/route").GET;
let validate: typeof import("@/lib/sync/validate");

function answer(req: IncomingMessage, res: ServerResponse) {
  hits.push(req.url ?? "");
  const r = routes[req.url ?? ""] ?? { status: 404, body: "no such page" };
  if (r === "hang") return; // Never answers: the caller's own timeout must end the wait.
  res.writeHead(r.status, r.headers);
  res.end(r.body);
}

beforeAll(async () => {
  server = createServer(answer);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Local models: the Ollama stand-in lists none, so only LiteLLM is asked.
  ollama = createServer((_req, res) => res.end(JSON.stringify({ models: [] })));
  await new Promise<void>((ok) => ollama.listen(0, "127.0.0.1", ok));
  process.env.MUSTER_OLLAMA_PORT = String((ollama.address() as AddressInfo).port);
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  check = await import("@/app/settings/check");
  asked = await import("@/lib/ask-chat");
  ({ GET } = await import("@/app/api/models/route"));
  validate = await import("@/lib/sync/validate");
  db.setMode("live");
  db.setSecret("llmKey", KEY);
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
  ollama.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  hits = [];
  routes = {
    "/v1/models": { status: 200, body: OK_MODELS },
    "/v1/chat/completions": { status: 200, body: OK_CHAT },
  };
  db.setMode("live");
  db.saveSettings({ llmUrl: base, summaryModel: "litellm:team/chat", llmModel: "" });
});

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
describe("checkLlm says what the server answered", () => {
  it("names the list that is not a model list, with its status and start", async () => {
    routes["/v1/models"] = { status: 200, body: '{"models":["gpt-4o"]}' };
    const r = await check.checkLlm();
    expect(r.ok).toBe(false);
    expect(r.message).not.toContain("cannot use any model");
    expect(r.message).toContain("not with a list of models");
    expect(r.message).toContain(`Address: ${base}/v1/models`);
    expect(r.message).toContain("Status: 200");
    expect(r.message).toContain('Server said: {"models":["gpt-4o"]}');
    expect(r.message).toMatch(/^[^\n]+\n\nAddress: /);
  });

  it("says the key has no models assigned", async () => {
    routes["/v1/models"] = { status: 200, body: '{"data":[]}' };
    const r = await check.checkLlm();
    expect(r.message).toContain("This key has no models assigned.\n\nAddress: ");
    expect(r.message).toContain(`Address: ${base}/v1/models`);
  });

  it("says the server lists models, but none writes text, when /model/info has only other kinds", async () => {
    routes["/model/info"] = {
      status: 200,
      body: JSON.stringify({ data: [{ model_name: "team/embed", model_info: { mode: "embedding" } }] }),
    };
    routes["/v1/models"] = { status: 200, body: '{"data":[]}' };
    const r = await check.checkLlm();
    expect(r.message).toContain("The server lists models, but none of them writes text.");
    expect(r.message).toContain("Skipped as not writing text: team/embed");
    expect(r.message).not.toContain("no models assigned");
  });

  it("does not offer a model that /model/info says is not a chat model", async () => {
    routes["/model/info"] = {
      status: 200,
      body: JSON.stringify({ data: [{ model_name: "team/embed-small", model_info: { mode: "embedding" } }] }),
    };
    routes["/v1/models"] = { status: 200, body: JSON.stringify({ data: [{ id: "team/embed-small" }] }) };
    const r = await check.checkLlm();
    expect(r.ok).toBe(false);
    expect(r.message).toContain("The server lists models, but none of them writes text.");
    expect(r.message).toContain("Skipped as not writing text: team/embed-small");
  });

  it("names the models that were skipped as not writing text", async () => {
    routes["/v1/models"] = {
      status: 200,
      body: JSON.stringify({ data: [{ id: "text-embedding-3" }, { id: "whisper-1" }] }),
    };
    const r = await check.checkLlm();
    expect(r.message).toContain("Skipped as not writing text: text-embedding-3, whisper-1");
    expect(r.message).toContain("Status: 200");
    expect(r.message).toContain("Model name in Settings, LiteLLM");
  });

  it("shows the start of a login page, asked once", async () => {
    routes["/v1/models"] = { status: 200, body: "<html><body>Sign in</body></html>" };
    const r = await check.checkLlm();
    expect(r.message).toContain("LiteLLM answered, but not with data.");
    expect(r.message).toContain("Status: 200");
    expect(r.message).toContain("Server said: <html><body>Sign in</body></html>");
    expect(hits.filter((u) => u === "/v1/models")).toHaveLength(2); // once in each header style
  });

  it("names the redirect target and does not follow it", async () => {
    routes["/v1/models"] = { status: 302, body: "", headers: { location: "/login" } };
    routes["/login"] = { status: 200, body: "<html>login</html>" };
    const r = await check.checkLlm();
    expect(r.message).toContain("Status: 302");
    expect(r.message).toContain("Redirects to /login");
    expect(hits).not.toContain("/login");
  });

  it("hides the key in a redirect target", async () => {
    routes["/v1/models"] = { status: 302, body: "", headers: { location: `/login?key=${KEY}` } };
    const r = await check.checkLlm();
    expect(r.message).toContain("Redirects to /login?key=[key hidden]");
    expect(r.message).not.toContain(KEY);
  });

  it.each([401, 403, 404, 500])("gives the server's text, cut, and none of the key (%i)", async (status) => {
    const echo = `{"error":"got Bearer ${KEY} and sk-abcdef12345 and ${KEY_HASH} ${"x".repeat(900)}"}`;
    routes["/v1/models"] = { status, body: echo };
    const r = await check.checkLlm();
    expect(r.message).toContain(`Status: ${status}`);
    expect(r.message).toContain('Server said: {"error":"got');
    expect(r.message).not.toContain(KEY);
    expect(r.message).not.toContain("sk-abcdef12345");
    expect(r.message).not.toContain(KEY_HASH);
    expect(r.message).not.toContain("Bearer sk");
    expect(r.message.length).toBeLessThan(800);
  });

  it("says a refused key is refused, with what to try", async () => {
    routes["/v1/models"] = { status: 401, body: "" };
    const r = await check.checkLlm();
    expect(r.message).toContain("LiteLLM rejected the key.");
    expect(r.message).toContain("Try: Check the key in Settings.");
  });

  it("says when no server answers, with no HTTP status", async () => {
    const closed = await (async () => {
      const s = createServer();
      await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
      const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
      await new Promise<void>((ok) => s.close(() => ok()));
      return url;
    })();
    db.saveSettings({ llmUrl: closed });
    const r = await check.checkLlm();
    expect(r.message).toContain("Could not reach LiteLLM.");
    expect(r.message).toContain(`Address: ${closed}/model/info`);
    expect(r.message).toContain("Status: no HTTP status");
    expect(r.message).toContain("\nTry: ");
  });

  it("says when a server never answers, with no HTTP status", { timeout: 20_000 }, async () => {
    routes["/v1/models"] = "hang";
    const r = await check.checkLlm();
    expect(r.message).toContain("Could not reach LiteLLM.");
    expect(r.message).toContain("It did not answer in time.");
    expect(r.message).toContain(`Address: ${base}/v1/models`);
    expect(r.message).toContain("Status: no HTTP status");
  });

  it("accepts an address typed with /v1 and checks it once", async () => {
    const saved = validate.normalizeLlmUrl(`${base}/V1/`);
    expect(saved).toBe(base);
    db.saveSettings({ llmUrl: saved ?? "" });
    const r = await check.checkLlm();
    expect(r.ok).toBe(true);
    expect(hits).toEqual(["/model/info", "/v1/models"]);
  });
});

describe("the model list says which case it is", () => {
  it("gives the reason from the list the models page reads", async () => {
    routes["/v1/models"] = { status: 200, body: '{"data":[]}' };
    const offer = await (await GET(new Request(`${ORIGIN}/api/models`))).json();
    expect(offer.problem.startsWith("This key has no models assigned.\n\n")).toBe(true);
    expect(offer.models).toEqual([]);
  });

  it("names skipped models in the list the models page reads", async () => {
    routes["/v1/models"] = { status: 200, body: JSON.stringify({ data: [{ id: "whisper-1" }] }) };
    const offer = await (await GET(new Request(`${ORIGIN}/api/models`))).json();
    expect(offer.problem).toContain("Skipped as not writing text: whisper-1");
  });

  it("gives the same facts to the Ask Shlomi question", async () => {
    db.saveSettings({ summaryModel: "" });
    routes["/v1/models"] = { status: 200, body: '{"data":[]}' };
    const r = await asked.chat("how is the team", []);
    expect(r).toMatchObject({ kind: "failed", message: expect.stringContaining("This key has no models assigned.") });
    expect(hits).toEqual(["/model/info", "/v1/models", "/model/info", "/v1/models"]);
  });

  it("says when a chat reply has no choices", async () => {
    routes["/v1/chat/completions"] = { status: 200, body: '{"id":"x"}' };
    const r = await asked.chat("how is the team", []);
    expect(r.kind).toBe("failed");
    if (r.kind !== "failed") return;
    expect(r.message).toContain("LiteLLM answered, but not with a chat reply.");
    expect(r.message).toContain(`Address: ${base}/v1/chat/completions`);
    expect(r.message).toContain("Status: 200");
  });

  it("says when Ask Shlomi's answer comes too late, with the facts", async () => {
    routes["/v1/chat/completions"] = "hang";
    const r = await asked.chat("how is the team", [], { timeoutMs: 300 });
    expect(r.kind).toBe("failed");
    if (r.kind !== "failed") return;
    expect(r.message.startsWith("LiteLLM took too long to answer.\n\n")).toBe(true);
    expect(r.message).toContain(`Address: ${base}/v1/chat/completions`);
  });
});

describe("a model typed by hand", () => {
  it("is tried once, saved, and offered when the list gives nothing", async () => {
    routes["/v1/models"] = { status: 200, body: '{"data":[]}' };
    const r = await check.checkLlmModel(form({ model: "my-model" }));
    expect(r).toEqual({ ok: true, saved: true, message: expect.stringContaining("my-model") });
    expect(db.getSettings().llmModel).toBe("my-model");
    expect(db.getSettings().summaryModel).toBe("litellm:my-model");
    const offer = await (await GET(new Request(`${ORIGIN}/api/models`))).json();
    expect(offer.models.map((m: { id: string }) => m.id)).toContain("litellm:my-model");
    expect(offer.problem).toBe("");
  });

  it("does not mark the server failed when the model is slow", async () => {
    db.saveSettings({ llmFailed: false });
    const never = vi.fn(() => Promise.reject(new DOMException("timeout", "TimeoutError")));
    vi.stubGlobal("fetch", never);
    try {
      const r = await check.checkLlmModel(form({ model: "my-model" }));
      expect(r.ok).toBe(false);
      expect(db.getSettings().llmFailed).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the same facts when the name does not work", async () => {
    routes["/v1/chat/completions"] = { status: 404, body: "no such model" };
    const r = await check.checkLlmModel(form({ model: "nope" }));
    expect(r.ok).toBe(false);
    expect(r.message).toContain("LiteLLM did not accept this request.");
    expect(r.message).toContain("Try: Check the model name, exactly as LiteLLM lists it.");
    expect(r.message).not.toContain("nothing at this address");
    expect(r.message).toContain(`Address: ${base}/v1/chat/completions`);
    expect(r.message).toContain("Status: 404");
    expect(r.message).toContain("Server said: no such model");
    expect(db.getSettings().llmModel).toBe("");
  });

  it("points at the model name when the server refuses it with 400", async () => {
    routes["/v1/chat/completions"] = { status: 400, body: '{"error":"Invalid model name nope"}' };
    const r = await check.checkLlmModel(form({ model: "nope" }));
    expect(r.ok).toBe(false);
    expect(r.message).toContain("LiteLLM did not accept this request.");
    expect(r.message).toContain("Try: Check the model name, exactly as LiteLLM lists it.");
    expect(r.message).toContain("Status: 400");
    expect(r.message).toContain('Server said: {"error":"Invalid model name nope"}');
    expect(db.getSettings().llmModel).toBe("");
  });

  it("is cleared when the address changes", async () => {
    db.saveSettings({ llmModel: "my-model", summaryModel: "litellm:my-model" });
    const { saveLlm } = await import("@/app/settings/actions");
    const r = await saveLlm(form({ url: `${base}/elsewhere`, token: KEY }));
    expect(r.ok).toBe(true);
    expect(db.getSettings().llmModel).toBe("");
    expect(db.getSettings().summaryModel).toBe("");
  });

  it("keeps a local Ollama choice when the address changes", async () => {
    db.saveSettings({ llmModel: "my-model", summaryModel: "ollama:small:4b" });
    const { saveLlm } = await import("@/app/settings/actions");
    const r = await saveLlm(form({ url: `${base}/elsewhere`, token: KEY }));
    expect(r.ok).toBe(true);
    expect(db.getSettings().llmModel).toBe("");
    expect(db.getSettings().summaryModel).toBe("ollama:small:4b");
  });
});
