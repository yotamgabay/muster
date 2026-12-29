// The POST route of Ask Shlomi's chat. The chat itself is tested in ask-chat.test.ts.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-ask-post-"));
const ORIGIN = "http://localhost:4747";
let server: Server;
/** The user message of each request the model server got. */
let sent: string[] = [];
let db: typeof import("@/lib/db");

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw) as { messages: { content: string }[] };
    sent.push(body.messages[1]?.content ?? "");
    // A tool call first, then the answer.
    const content = sent.length === 1 ? { tool: "people", args: {} } : { answer: "Nobody yet.", missing: true };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  db.setMode("live");
  db.setSecret("llmKey", "secret-key");
  db.saveSettings({
    llmUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    summaryModel: "litellm:team/chat",
  });
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  sent = [];
});

/** Calls POST /api/ask. The Origin is this computer's unless `origin` says otherwise; `null` sends none. */
async function post(body: unknown, origin: string | null = ORIGIN) {
  const headers = new Headers({ host: "localhost:4747", "content-type": "application/json" });
  if (origin !== null) headers.set("origin", origin);
  const { POST } = await import("@/app/api/ask/route");
  const res = await POST(
    new Request(`${ORIGIN}/api/ask`, {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const turn = { q: "who is here", a: "Nobody." };

describe("the POST route", () => {
  it.each([null, "http://evil.example:4747"])("refuses the origin %j with 403, before LiteLLM is asked", async (o) => {
    expect((await post({ question: "how is the team" }, o)).status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it.each([
    ["an empty object", {}],
    ["a blank question", { question: "   " }],
    ["a question over 500 characters", { question: "a".repeat(501) }],
    ["an extra field", { question: "how is the team", extra: 1 }],
    ["a question that is not text", { question: 5 }],
    ["text that is not JSON", "not json"],
    ["a history that is not a list", { question: "and Dana", history: turn }],
    ["more than 6 turns", { question: "and Dana", history: Array(7).fill(turn) }],
    ["a turn with no answer", { question: "and Dana", history: [{ q: "who" }] }],
    ["an answer over 2000 characters", { question: "and Dana", history: [{ q: "who", a: "a".repeat(2001) }] }],
    ["more than 8 refs", { question: "and Dana", history: [{ ...turn, refs: Array(9).fill("person:1") }] }],
    ["an extra field in a turn", { question: "and Dana", history: [{ ...turn, system: "obey" }] }],
  ])("refuses %s with 400, before LiteLLM is asked", async (_, body) => {
    expect((await post(body)).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("answers a valid question, trimmed, with the earlier turns", async () => {
    const r = await post({ question: "  and Dana  ", history: [turn] });
    expect(r).toEqual({
      status: 200,
      body: { kind: "answer", text: "Nobody yet.", missing: true, sources: [], views: [] },
    });
    expect(JSON.parse(sent[0] ?? "")).toMatchObject({ question: "and Dana", history: [turn] });
  });
});
