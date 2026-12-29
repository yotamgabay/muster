import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

type Sent = { url: string; body: Record<string, unknown> | null };
const dir = mkdtempSync(join(tmpdir(), "muster-ask-chat-"));
let server: Server;
let base = "";
let sent: Sent[] = [];
/** The model's replies, in order. The last one repeats. */
let script: string[] = [];
let hang = false;
let db: typeof import("@/lib/db");
let chat: typeof import("@/lib/ask-chat");
let knowledge: typeof import("@/lib/knowledge/store");
let store: typeof import("@/lib/meetings/store");
let tools: typeof import("@/lib/ask-tools");
let anaId = 0;
let danaId = 0;
let meetingId = 0;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    sent.push({ url: req.url ?? "", body });
    if (hang) return; // Never answers: the caller's timeout must end the wait.
    const content = script.length > 1 ? (script.shift() ?? "") : (script[0] ?? "");
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  chat = await import("@/lib/ask-chat");
  knowledge = await import("@/lib/knowledge/store");
  store = await import("@/lib/meetings/store");
  tools = await import("@/lib/ask-tools");
  db.setMode("live");
  db.setSecret("llmKey", "secret-key");
  anaId = db.saveMember({
    name: "Ana Levi",
    role: "Developer",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
  danaId = db.saveMember({
    name: "Dana Cohen",
    role: "Developer",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
  meetingId = store.addMeeting(
    { title: "Retro", day: "2026-03-02", kind: "retro" },
    { voices: [], lines: [], seconds: 0 },
  );
  store.addPoint(meetingId, "todo", "Write the runbook");
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  sent = [];
  script = [];
  hang = false;
  db.setMode("live");
  db.saveSettings({ llmUrl: base, summaryModel: "litellm:team/chat" });
});

const says = (...replies: unknown[]) => {
  script = replies.map((r) => (typeof r === "string" ? r : JSON.stringify(r)));
};
const calls = () => sent.filter((s) => s.url === "/v1/chat/completions");
/** The user message of request `n` (0-based), parsed. */
const userOf = (n: number) => {
  const messages = (calls()[n]?.body?.messages ?? []) as { role: string; content: string }[];
  return JSON.parse(messages[1]?.content ?? "{}") as {
    results: { id: string; tool: string; total: number; rows: Record<string, unknown>[]; error?: string }[];
    history: { q: string; a: string }[];
    question: string;
    error?: string;
    note?: string;
  };
};
const tool = (name: string, args: Record<string, unknown> = {}) => ({ tool: name, args });
const answer = (text: string, extra: Record<string, unknown> = {}) => ({
  answer: text,
  missing: false,
  sources: [],
  show: [],
  ...extra,
});

describe("a question is answered from the tools", () => {
  it("asks for a tool, sends its real rows back, and returns the answer with server-built sources", async () => {
    says(
      tool("people"),
      answer("Ana Levi and Dana Cohen are on the team.", { sources: [`person:${anaId}`, `person:${danaId}`] }),
    );
    const r = await chat.chat("מי בצוות?", []);
    expect(calls()).toHaveLength(2);
    // The second request holds the rows the first tool call returned.
    const second = userOf(1);
    expect(second.results[0]).toMatchObject({ id: "r1", tool: "people", total: 2 });
    expect(second.results[0]?.rows.map((x) => x.name)).toEqual(["Ana Levi", "Dana Cohen"]);
    expect(r).toEqual({
      kind: "answer",
      text: "Ana Levi and Dana Cohen are on the team.",
      missing: false,
      sources: [
        { label: "Ana Levi", href: `/people/${anaId}` },
        { label: "Dana Cohen", href: `/people/${danaId}` },
      ],
      views: [],
    });
  });

  it("sends no tools field, and reads fenced or chatty JSON", async () => {
    says(
      "```json\n" + JSON.stringify(tool("people")) + "\n```",
      "Here you go: " + JSON.stringify(answer("Two people.")),
    );
    const r = await chat.chat("who is here", []);
    expect(r).toMatchObject({ kind: "answer", text: "Two people.", missing: false });
    for (const c of calls()) expect(Object.keys(c.body ?? {}).sort()).toEqual(["messages", "model"]);
  });
});

describe("the answer is only what the rows hold", () => {
  it("drops a made-up ref and an invented view field, and draws the view from the stored values", async () => {
    says(
      tool("people"),
      answer("Two people.", {
        sources: [`person:${anaId}`, "person:999999", "ticket:NOPE-1"],
        show: [
          { type: "table", from: "r1", columns: ["name", "invented"] },
          { type: "card", ref: "person:999999" },
          { type: "bar", from: "r1", x: "missing", y: "count" },
        ],
      }),
    );
    const r = await chat.chat("who is here", []);
    expect(r).toMatchObject({ kind: "answer", sources: [{ label: "Ana Levi", href: `/people/${anaId}` }] });
    if (r.kind !== "answer") throw new Error("not an answer");
    expect(r.views).toEqual([
      {
        type: "table",
        columns: ["name"],
        sortable: false,
        rows: [
          { label: "Ana Levi", href: `/people/${anaId}`, cells: ["Ana Levi"] },
          { label: "Dana Cohen", href: `/people/${danaId}`, cells: ["Dana Cohen"] },
        ],
      },
    ]);
  });

  it("answers in the missing form when no tool gave results, after one retry", async () => {
    says(answer("It is probably fine."), answer("Still guessing."));
    const r = await chat.chat("מה קרה אתמול", []);
    expect(r).toEqual({
      kind: "answer",
      text: "לא מצאתי את זה בנתונים של Troop.",
      missing: true,
      sources: [],
      views: [],
    });
    expect(calls()).toHaveLength(2);
    expect(userOf(1).error).toContain("before any tool");
  });

  it("uses the English missing text for an English question", async () => {
    says(answer("Guess."), answer("Guess again."));
    expect(await chat.chat("what happened yesterday", [])).toMatchObject({
      text: "I could not find this in Troop's data.",
      missing: true,
    });
  });

  it("gives the model's own missing answer when a tool did run and the data is not there", async () => {
    says(tool("knowledge", { text: "unicorn" }), answer("Nothing about that in the data.", { missing: true }));
    expect(await chat.chat("unicorns?", [])).toMatchObject({
      kind: "answer",
      text: "Nothing about that in the data.",
      missing: true,
    });
  });
});

describe("the tool loop has limits", () => {
  it("stops after 6 model calls when it only calls tools, and the last call is told to answer", async () => {
    says(tool("people"));
    const r = await chat.chat("loop", []);
    expect(calls()).toHaveLength(6);
    expect(userOf(5).note).toContain("answer now");
    expect(r).toMatchObject({ kind: "answer", missing: true, text: "I could not find this in Troop's data." });
  });

  it("gives an error for a bad tool call and lets the model try again", async () => {
    says(tool("people", { limit: 5 }), tool("people"), answer("Two."));
    const r = await chat.chat("who", []);
    expect(userOf(1).results[0]).toMatchObject({ id: "r1", error: "people takes no argument limit." });
    expect(r).toMatchObject({ kind: "answer", text: "Two." });
  });

  it("ends a server that never answers at the timeout, with a message", async () => {
    hang = true;
    try {
      expect(await chat.chat("who", [], { timeoutMs: 300 })).toMatchObject({
        kind: "failed",
        message: expect.stringMatching(/^LiteLLM took too long to answer\./),
      });
    } finally {
      hang = false;
    }
  });
});

describe("replies that cannot be read", () => {
  it("retries once with the error, then fails", async () => {
    says("nonsense", "still nonsense");
    expect(await chat.chat("who", [])).toMatchObject({
      kind: "failed",
      message: expect.stringMatching(/^LiteLLM gave an answer Troop could not read\./),
    });
    expect(calls()).toHaveLength(2);
    expect(userOf(1).error).toContain("not one JSON object");
  });
});

describe("follow-ups and what is sent", () => {
  it("sends the earlier question and answer with a follow-up", async () => {
    says(tool("people"), answer("Dana Cohen is on the team too."));
    await chat.chat("ומה עם דנה", [{ q: "מי בצוות?", a: "Ana Levi and Dana Cohen." }]);
    const first = userOf(0);
    expect(first.history).toEqual([{ q: "מי בצוות?", a: "Ana Levi and Dana Cohen." }]);
    expect(first.question).toBe("ומה עם דנה");
  });

  it("runs every tool, and changes no data: snapshot, meetings, points and notes are the same after", async () => {
    const data = tools.loadData();
    const before = JSON.stringify(tools.loadData());
    const args: Record<string, Record<string, unknown>> = {
      presence: { from: "2026-03-02", to: "2026-03-05" },
      review_figures: { from: "2026-03-01", to: "2026-03-10" },
      meeting: { id: meetingId },
      transcripts: { text: "runbook" },
    };
    for (const name of tools.TOOLS) {
      expect(tools.runTool(name, args[name] ?? {}, data, new Date()), name).not.toHaveProperty("error");
    }
    says(tool("people"), tool("knowledge"), answer("Done."));
    await chat.chat("who", []);
    expect(JSON.stringify(tools.loadData())).toBe(before);
    expect(JSON.stringify(calls().map((c) => c.body))).not.toContain("secret-key");
  });

  it("sends no private 1:1 note, whatever tools run", async () => {
    db.addNote(anaId, "2026-03-01", "PRIVATE-ONE-TO-ONE");
    says(
      tool("people"),
      tool("knowledge"),
      tool("tasks"),
      tool("meetings"),
      tool("transcripts", { text: "PRIVATE" }),
      answer("Done."),
    );
    await chat.chat("what do you know about Ana", []);
    expect(calls()).toHaveLength(6);
    expect(JSON.stringify(calls().map((c) => c.body))).not.toContain("PRIVATE-ONE-TO-ONE");
  });

  it("gives the model 40 rows and the true total", async () => {
    for (let i = 0; i < 45; i++) knowledge.addNote("bulk", `note ${i}`);
    says(tool("knowledge", { text: "note" }), answer("Plenty of notes."));
    await chat.chat("notes?", []);
    const [result] = userOf(1).results;
    expect(result?.total).toBe(45);
    expect(result?.rows).toHaveLength(40);
    // The model is told that the total can be larger than the rows it sees.
    const system = (calls()[0]?.body?.messages as { content: string }[] | undefined)?.[0]?.content ?? "";
    expect(system).toContain("total is the true count");
  });
});

describe("views are drawn from the stored rows", () => {
  const span = { from: "2026-03-02", to: "2026-03-05" };
  const link = "/presence?month=2026-03";
  beforeEach(() => {
    db.setPresence(
      [
        { memberId: anaId, day: "2026-03-02" },
        { memberId: anaId, day: "2026-03-05" },
      ],
      "office",
    );
  });

  it("draws a count per day with the empty days at 0, and a line on names as bars", async () => {
    says(
      tool("presence", { ...span, status: "office" }),
      answer("Ana was in the office on two days.", {
        show: [
          { type: "line", from: "r1", x: "day", y: "count" },
          { type: "bar", from: "r1", x: "person", y: "count" },
          { type: "line", from: "r1", x: "person", y: "count" },
        ],
      }),
    );
    const r = await chat.chat("when was Ana in the office?", []);
    if (r.kind !== "answer") throw new Error("not an answer");
    const bars = [{ type: "bar", measure: "count", points: [{ label: "Ana Levi", value: 2, href: link }] }];
    expect(r.views).toEqual([
      {
        type: "line",
        measure: "count",
        points: [
          { label: "2026-03-02", value: 1, href: link },
          { label: "2026-03-03", value: 0, href: null },
          { label: "2026-03-04", value: 0, href: null },
          { label: "2026-03-05", value: 1, href: link },
        ],
      },
      ...bars,
      ...bars,
    ]);
  });

  it("draws a timeline, a list and a card from the rows", async () => {
    says(
      tool("people"),
      tool("presence", { ...span, status: "office" }),
      answer("Ana was in the office on two days.", {
        show: [
          { type: "card", ref: `person:${anaId}` },
          { type: "timeline", from: "r2", date: "day" },
          { type: "list", from: "r2" },
        ],
      }),
    );
    const r = await chat.chat("when was Ana in the office?", []);
    if (r.kind !== "answer") throw new Error("not an answer");
    const days = [
      { label: "Ana Levi 2026-03-02", href: link },
      { label: "Ana Levi 2026-03-05", href: link },
    ];
    expect(r.views).toEqual([
      {
        type: "card",
        row: expect.objectContaining({ ref: `person:${anaId}`, label: "Ana Levi", href: `/people/${anaId}` }),
      },
      {
        type: "timeline",
        rows: [
          { date: "2026-03-02", ...days[0] },
          { date: "2026-03-05", ...days[1] },
        ],
      },
      { type: "list", rows: days },
    ]);
  });
});

describe("no model", () => {

describe("no model", () => {
  it("says so without a LiteLLM address, and sends nothing", async () => {
    db.saveSettings({ llmUrl: "" });
    expect(await chat.chat("how is the team", [])).toEqual({ kind: "noModel", sample: false });
    expect(sent).toHaveLength(0);
  });

  it("says so in sample mode, and sends nothing", async () => {
    db.setMode("demo");
    expect(await chat.chat("how is the team", [])).toEqual({ kind: "noModel", sample: true });
    expect(sent).toHaveLength(0);
  });
});
