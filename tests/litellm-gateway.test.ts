import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

// A fake company gateway: LiteLLM sits behind it, reached through a path that carries the real address.
const PREFIX = "/forward/https://litellm.example.com";
type Mode =
  | "key"
  | "ignore"
  | "bearer"
  | "noInfo"
  | "echo"
  | "refuse"
  | "bearerRefuse"
  | "denyAll"
  | "otherFails"
  | "redirectKey"
  | "loginKey";
type Seen = { url: string; key: string | string[] | undefined; auth: string | undefined };
const dir = mkdtempSync(join(tmpdir(), "muster-litellm-gateway-"));
const ANSWER = { who: "team", what: "work", period: "d5", filter: "all", view: "list" };
const INFO = {
  data: [
    { model_name: "team/chat", model_info: { mode: "chat" }, litellm_params: { api_key: "sk-provider-secret" } },
    { model_name: "team/answers", model_info: { mode: "responses" } },
    { model_name: "team/plain" },
    { model_name: "team/embed", model_info: { mode: "embedding" } },
    { model_name: "team/chat", model_info: { mode: "chat" } },
  ],
};
const LISTED = ["team/chat", "team/answers", "team/plain"];

let server: Server;
let base = "";
let mode: Mode = "key";
let key = "";
let v1: { data: { id: string }[] } = { data: [] };
let seen: Seen[] = [];
let serial = 0;
let db: typeof import("@/lib/db");
let check: typeof import("@/app/settings/check");
let asked: typeof import("@/lib/ask-chat");
/** What the model writes back. */
let content: object = ANSWER;
let litellm: typeof import("@/lib/meetings/litellm");
let validate: typeof import("@/lib/sync/validate");

function gateway(req: IncomingMessage, res: ServerResponse) {
  const url = req.url ?? "";
  const xkey = req.headers["x-litellm-api-key"];
  const auth = req.headers.authorization;
  seen.push({ url, key: xkey, auth });
  if (!url.startsWith(`${PREFIX}/`)) return res.writeHead(404).end("no such page");
  const path = url.slice(PREFIX.length);
  if (mode === "denyAll") return res.writeHead(403).end('{"error":"team may not use this model"}');
  // LiteLLM refuses the team on the key header; the gateway fails on Bearer with its own error.
  if (mode === "otherFails") {
    if (xkey === key) return res.writeHead(403).end('{"error":"team may not use this model"}');
    return res.writeHead(500).end('{"error":"boom"}');
  }
  // The gateway sends the LiteLLM header to its sign-in page; Bearer is refused by LiteLLM itself.
  if (mode === "redirectKey" || mode === "loginKey") {
    if (auth === `Bearer ${key}`) return res.writeHead(403).end('{"error":"team may not use this model"}');
    if (mode === "redirectKey") return res.writeHead(302, { location: "/sign-in" }).end();
    return res.writeHead(200, { "content-type": "text/html" }).end("<html>Sign in</html>");
  }
  if (mode === "echo") return res.writeHead(500).end(`{"error":"got ${auth ?? ""} and ${xkey ?? ""}"}`);
  if (mode === "noInfo" && path === "/model/info") return res.writeHead(404).end("no such page");
  // LiteLLM refuses the model for this team; the gateway in front answers Bearer with its own sign-in.
  if (mode === "refuse" && path === "/v1/chat/completions") {
    if (xkey === key) return res.writeHead(403).end('{"error":"team may not use this model"}');
    return res.writeHead(401).end('{"error":"gateway sign-in"}');
  }
  if (mode === "bearerRefuse" && path === "/v1/chat/completions") {
    if (auth === `Bearer ${key}`) return res.writeHead(403).end('{"error":"team may not use this model"}');
    return res.writeHead(401).end('{"error":"no api key"}');
  }
  if (mode === "bearerRefuse" && (path === "/model/info" || path === "/v1/models")) {
    if (auth === `Bearer ${key}`) return res.writeHead(403).end('{"error":"team may not use this model"}');
    return res.writeHead(401).end('{"error":"no api key"}');
  }
  const allowed =
    mode === "bearer" ? auth === `Bearer ${key}` : mode === "key" ? xkey === key && auth === undefined : xkey === key;
  if (!allowed) return res.writeHead(401).end("{}");
  if (path === "/model/info") return res.end(JSON.stringify(INFO));
  if (path === "/v1/models") return res.end(JSON.stringify(v1));
  if (path === "/v1/chat/completions")
    return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
  return res.writeHead(404).end("{}");
}

beforeAll(async () => {
  server = createServer(gateway);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  check = await import("@/app/settings/check");
  asked = await import("@/lib/ask-chat");
  litellm = await import("@/lib/meetings/litellm");
  validate = await import("@/lib/sync/validate");
  db.setMode("live");
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  serial += 1;
  // A new invented key per test: the style that worked is remembered per address and key.
  key = `sk-invented-${serial}-0123456789`;
  mode = "key";
  content = ANSWER;
  v1 = { data: [] };
  seen = [];
  db.setMode("live");
  db.setSecret("llmKey", key);
  db.saveSettings({ llmUrl: `${base}${PREFIX}`, summaryModel: "litellm:team/chat", llmModel: "" });
});

const access = () => ({ url: `${base}${PREFIX}`, key });
const summary = () => litellm.askLite(access(), { model: "team/chat", system: "Sum up.", text: "Notes", schema: {} });
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe("a gateway that takes the LiteLLM header alone", () => {
  it("is connected, and counts only chat, responses and no-mode models", async () => {
    const r = await check.checkLlm();
    expect(r).toEqual({ ok: true, saved: true, message: "Connected. 3 models to choose from." });
    expect(seen.every((s) => s.key === key && s.auth === undefined)).toBe(true);
  });

  it("gives a summary, a typed model and a question with the header alone", async () => {
    expect(await summary()).toEqual(ANSWER);
    const typed = await check.checkLlmModel(form({ model: "team/chat" }));
    expect(typed).toEqual({ ok: true, saved: true, message: expect.stringContaining("team/chat") });
    content = { answer: "Fine.", missing: false, sources: [], show: [] };
    const question = await asked.chat("how is the team", []);
    expect(question.kind).toBe("answer");
    expect(seen.some((s) => s.auth !== undefined)).toBe(false);
  });

  it("works with a gateway that ignores Authorization", async () => {
    mode = "ignore";
    expect(await litellm.chatModels(access())).toEqual(LISTED);
    expect(seen.every((s) => s.key === key)).toBe(true);
  });

  it("never shows the key, not even when the gateway echoes it", async () => {
    mode = "echo";
    const r = await check.checkLlm();
    expect(r.ok).toBe(false);
    expect(r.message).toContain("LiteLLM failed on its side.");
    expect(r.message).toContain('Server said: {"error":"got and [key hidden]"}');
    expect(r.message).not.toContain(key);
    expect(r.message).not.toContain("Bearer sk");
  });
});

describe("a server that takes Bearer", () => {
  it("still works, and the next list call goes straight to Bearer", async () => {
    mode = "bearer";
    expect(await litellm.chatModels(access())).toEqual(LISTED);
    seen = [];
    expect(await litellm.chatModels(access())).toEqual(LISTED);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.auth).toBe(`Bearer ${key}`);
    expect(seen[0]?.key).toBeUndefined();
    expect(await summary()).toEqual(ANSWER);
  });

  it("falls back to Bearer for a summary, with no list call first", async () => {
    mode = "bearer";
    expect(await summary()).toEqual(ANSWER);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.key).toBe(key);
    expect(seen[0]?.auth).toBeUndefined();
    expect(seen[1]?.auth).toBe(`Bearer ${key}`);
    expect(seen[1]?.key).toBeUndefined();
    seen = [];
    expect(await summary()).toEqual(ANSWER);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.auth).toBe(`Bearer ${key}`);
  });
});

describe("a refused chat request", () => {
  it("shows LiteLLM's refusal, not the gateway's answer to Bearer", async () => {
    mode = "refuse";
    const r = await check.checkLlmModel(form({ model: "team/chat" }));
    expect(r.ok).toBe(false);
    expect(r.message).toContain("team may not use this model");
    expect(r.message).toContain("Status: 403");
    expect(r.message).not.toContain("gateway sign-in");
  });

  it("shows the 403 of a Bearer-only server, not the first 401", async () => {
    mode = "bearerRefuse";
    const r = await check.checkLlmModel(form({ model: "team/chat" }));
    expect(r.ok).toBe(false);
    expect(r.message).toContain("team may not use this model");
    expect(r.message).toContain("Status: 403");
    expect(r.message).not.toContain("rejected the key");
  });
});

describe("a 403 on the key header, then an error on Bearer", () => {
  it("shows the 403 of the chat request, not the 500 of Bearer", async () => {
    mode = "otherFails";
    const r = await check.checkLlmModel(form({ model: "team/chat" }));
    expect(r.ok).toBe(false);
    expect(r.message).toContain("team may not use this model");
    expect(r.message).toContain("Status: 403");
    expect(r.message).not.toContain("Status: 500");
  });

  it("shows the 403 of the list paths, not the 500 of Bearer", async () => {
    mode = "otherFails";
    const err = await litellm.chatModels(access()).catch((e: unknown) => e);
    expect(String(err)).toContain("team may not use this model");
    expect(String(err)).toContain("Status: 403");
    expect(String(err)).not.toContain("Status: 500");
  });
});

for (const [name, gate] of [
  ["a redirect", "redirectKey"],
  ["a login page", "loginKey"],
] as const) {
  describe(`${name} on the key header, then a 403 on Bearer`, () => {
    it("shows the 403 of the chat request, not the first answer", async () => {
      mode = gate;
      const r = await check.checkLlmModel(form({ model: "team/chat" }));
      expect(r.ok).toBe(false);
      expect(r.message).toContain("team may not use this model");
      expect(r.message).toContain("Status: 403");
      expect(r.message).not.toContain("sent the request somewhere else");
      expect(r.message).not.toContain("not with data");
    });

    it("shows the 403 of the list paths, not the first answer", async () => {
      mode = gate;
      const err = await litellm.chatModels(access()).catch((e: unknown) => e);
      expect(String(err)).toContain("team may not use this model");
      expect(String(err)).toContain("Status: 403");
      expect(String(err)).not.toContain("sent the request somewhere else");
      expect(String(err)).not.toContain("not with data");
    });
  });
}

describe("a 403 is remembered for the next call", () => {
  it("goes straight to the Bearer style that got the 403, with one request", async () => {
    mode = "bearerRefuse";
    await expect(summary()).rejects.toThrow("Status: 403");
    seen = [];
    await expect(summary()).rejects.toThrow("Status: 403");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.auth).toBe(`Bearer ${key}`);
    expect(seen[0]?.key).toBeUndefined();
  });

  it("goes straight to the key header that got the 403, with one request", async () => {
    mode = "refuse";
    await expect(summary()).rejects.toThrow("Status: 403");
    seen = [];
    await expect(summary()).rejects.toThrow("Status: 403");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.key).toBe(key);
    expect(seen[0]?.auth).toBeUndefined();
  });

  it("keeps the list calls on Bearer, two requests each, and still shows the 403", async () => {
    mode = "bearerRefuse";
    await expect(litellm.chatModels(access())).rejects.toThrow("Status: 403");
    seen = [];
    await expect(litellm.chatModels(access())).rejects.toThrow("Status: 403");
    expect(seen.map((s) => s.url)).toEqual([`${PREFIX}/model/info`, `${PREFIX}/v1/models`]);
    expect(seen.every((s) => s.auth === `Bearer ${key}` && s.key === undefined)).toBe(true);
  });

  it("uses the other style when the remembered one now fails, and remembers that one", async () => {
    mode = "bearerRefuse";
    await expect(summary()).rejects.toThrow("Status: 403");
    mode = "key";
    seen = [];
    expect(await summary()).toEqual(ANSWER);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.auth).toBe(`Bearer ${key}`);
    expect(seen[1]?.key).toBe(key);
    seen = [];
    expect(await summary()).toEqual(ANSWER);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.key).toBe(key);
  });

  it("still tries both styles when both answer 403", async () => {
    mode = "denyAll";
    await expect(summary()).rejects.toThrow("Status: 403");
    seen = [];
    await expect(summary()).rejects.toThrow("Status: 403");
    expect(seen).toHaveLength(2);
  });
});

describe("the model list", () => {
  it("falls back to /v1/models when there is no /model/info", async () => {
    mode = "noInfo";
    v1 = { data: [{ id: "team/old" }] };
    expect(await litellm.chatModels(access())).toEqual(["team/old"]);
    expect(seen.map((s) => s.url)).toContain(`${PREFIX}/v1/models`);
  });

  it("skips speech, image and embedding models by their kind, not by a word in their name", async () => {
    mode = "noInfo";
    const kept = ["team/speech-coach", "team/image-team-chat", "team/tts-review-chat", "team/transcript-summary"];
    const skipped = [
      "text-embedding-3",
      "whisper-1",
      "tts-1-hd",
      "dall-e-3",
      "gpt-image-1",
      "gpt-4o-mini-tts",
      "gpt-4o-transcribe",
      "bedrock/amazon.titan-embed-text-v2:0",
      "cohere.embed-english-v3",
      "rerank-english-v3.0",
      "omni-moderation-latest",
      "team/embed",
      "gemini/gemini-embedding-001",
      "gemini-2.5-flash-image",
      "chatgpt-image-latest",
      "jina-reranker-v2-base-multilingual",
      "mistral/mistral-embed",
      "codestral-embed",
      "snowflake-arctic-embed",
      "textembedding-gecko",
      "multimodalembedding@001",
      "embed-v-4-0",
      "gemini-embedding-exp-03-07",
      "imagen-4.0-generate-001",
      "imagegeneration@006",
      "xai/grok-2-image-1212",
      "stability.stable-image-core-v1:0",
      "distil-whisper-large-v3-en",
      "groq/playai-tts",
    ];
    v1 = { data: [...kept, ...skipped].map((id) => ({ id })) };
    expect(await litellm.chatModels(access())).toEqual(kept);
  });

  it("shows the 403 of a Bearer-only server on the list paths, not the first 401", async () => {
    mode = "bearerRefuse";
    const err = await litellm.chatModels(access()).catch((e: unknown) => e);
    expect(String(err)).toContain("team may not use this model");
    expect(String(err)).toContain("Status: 403");
    expect(String(err)).not.toContain("rejected the key");
  });

  it("keeps the address exactly, including the // inside its path", async () => {
    expect(validate.normalizeLlmUrl(`${base}${PREFIX}`)).toBe(`${base}${PREFIX}`);
    await check.checkLlm();
    expect(seen.map((s) => s.url)).toContain(`${PREFIX}/model/info`);
    expect(seen.every((s) => s.url.startsWith(`${PREFIX}/`))).toBe(true);
  });
});
