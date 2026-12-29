import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "muster-one-on-one-"));
let ollama: Server;
let asked: { system: string; text: string }[] = [];
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let summaries: typeof import("@/app/meetings/start-summary");
let tools: typeof import("@/lib/ask-tools");
let tasks: typeof import("@/lib/meetings/tasks");

/** What the fake model answers: notes, decisions, to-dos and follow-ups for a part; the summary for the last request. */
const PART = JSON.stringify({
  notes: "They talked about the report.",
  decisions: [{ text: "Ship the report on Friday", line: 1 }],
  todos: [{ text: "Send the draft", who: "", line: 2 }],
  followups: [{ text: "Ask about the budget", line: 2 }],
});
const FINAL = JSON.stringify({
  summary: "The report ships on Friday.",
  followups: [{ text: "Ask about the budget", line: 2 }],
});

beforeAll(async () => {
  ollama = createServer(async (req, res) => {
    if (req.url === "/model/info") return res.writeHead(404).end("{}");
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "small:4b" }] }));
    let body = "";
    for await (const c of req) body += c;
    const { messages } = JSON.parse(body);
    const a = { system: messages[0].content, text: messages[1].content };
    asked.push(a);
    res.end(JSON.stringify({ message: { content: a.text.startsWith("Notes:") ? FINAL : PART } }));
  });
  await new Promise<void>((ok) => ollama.listen(0, "127.0.0.1", ok));
  process.env.MUSTER_OLLAMA_PORT = String((ollama.address() as AddressInfo).port);
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  summaries = await import("@/app/meetings/start-summary");
  tools = await import("@/lib/ask-tools");
  tasks = await import("@/lib/meetings/tasks");
  db.setMode("live");
});
afterAll(() => {
  ollama.close();
  rmSync(dir, { recursive: true, force: true });
});

const day = "2026-01-05";
const transcript = {
  voices: ["S1", "S2"],
  lines: [
    { voice: 0, at: 0, text: "Let's ship the report, teamword zk8." },
    { voice: 1, at: 5, text: "Agreed, on Friday." },
  ],
  seconds: 10,
};

function member(name: string, active = true): number {
  return db.saveMember({ name, role: "", focus: 100, jiraAccountId: null, githubLogin: null, active, groupName: "" });
}
const memberOf = (id: number) => {
  const m = db.listMembers().find((x) => x.id === id);
  if (!m) throw new Error("no such member");
  return m;
};

/** Every string in a rendered tree, props included, so the text of a row can be looked for. */
function strings(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap((x) => strings(x));
  if (v && typeof v === "object") return Object.values(v).flatMap((x) => strings(x));
  return [];
}

describe("a 1:1 meeting: who it is with", () => {
  it("needs an active team member, for a saved meeting and for a recording", async () => {
    const away = member("Gone Person", false);
    const ana = member("Ana Levi");
    const about = { title: "1:1", day, kind: "oneonone" };
    const refused = { ok: false, message: "Choose who the 1:1 is with." };
    expect(await actions.importMeeting(about, transcript)).toMatchObject(refused);
    expect(await actions.importMeeting({ ...about, withId: away }, transcript)).toMatchObject(refused);
    const saved = await actions.importMeeting({ ...about, withId: ana }, transcript);
    expect(saved.ok).toBe(true);
    expect(store.getMeeting(saved.id!)).toMatchObject({ kind: "oneonone", withId: ana, withName: "Ana Levi" });

    expect(await actions.startRecording({ ...about }, 2)).toMatchObject(refused);
    const recorded = await actions.startRecording({ ...about, withId: ana }, 2);
    expect(recorded.ok).toBe(true);
    expect(store.getMeeting(recorded.id!)).toMatchObject({ kind: "oneonone", withId: ana, withName: "Ana Levi" });
    await actions.removeMeeting(recorded.id!, "live");
    await actions.removeMeeting(saved.id!, "live");
  });

  it("is set by editing the kind, kept while the title changes, and cleared for another kind", async () => {
    // A name of its own: a second "Ana Levi" would be told apart as "Ana Levi (2)".
    const ana = member("Noa Tal");
    const id = (await actions.importMeeting({ title: "Sync", day, kind: "retro" }, transcript)).id!;
    expect(await actions.editMeeting(id, "Sync", "oneonone", "live")).toMatchObject({
      ok: false,
      message: "Choose who the 1:1 is with.",
    });
    expect(await actions.editMeeting(id, "Sync", "oneonone", "live", ana)).toMatchObject({ ok: true });
    expect(store.getMeeting(id)).toMatchObject({ kind: "oneonone", withId: ana, withName: "Noa Tal" });
    expect(await actions.editMeeting(id, "1:1 renamed", "oneonone", "live", null)).toMatchObject({ ok: true });
    expect(store.getMeeting(id)).toMatchObject({ title: "1:1 renamed", withId: ana, withName: "Noa Tal" });
    expect(await actions.editMeeting(id, "Sync", "retro", "live")).toMatchObject({ ok: true });
    expect(store.getMeeting(id)).toMatchObject({ kind: "retro", withId: null, withName: "" });
    await actions.removeMeeting(id, "live");
  });

  it("keeps the meeting and the name when the member is deleted", async () => {
    const dana = member("Dana Park");
    const id = (
      await actions.importMeeting({ title: "1:1 with Dana", day, kind: "oneonone", withId: dana }, transcript)
    ).id!;
    db.deleteMember(dana);
    expect(store.getMeeting(id)).toMatchObject({ kind: "oneonone", withId: null, withName: "Dana Park" });
    await actions.removeMeeting(id, "live");
  });
});

describe("the summary of a 1:1", () => {
  it("uses the follow-up prompt and stores agreed points, to-dos and follow-ups", async () => {
    const ana = member("Ana Levi");
    const id = (await actions.importMeeting({ title: "1:1", day, kind: "oneonone", withId: ana }, transcript)).id!;
    const [first, second] = store.listVoices(id);
    await actions.setVoice(first!.id, ana, "", "live");
    await actions.setVoice(second!.id, null, "Sam", "live");
    asked = [];
    expect((await summaries.startSummary(id, "ollama:small:4b", true, "live")).ok).toBe(true);
    await vi.waitFor(() => expect(store.jobView(id)?.state).not.toBe("running"), 5000);

    expect(store.getMeeting(id)?.summary).toBe("The report ships on Friday.");
    expect(
      store
        .listPoints(id)
        .map((p) => p.kind)
        .sort(),
    ).toEqual(["decision", "question", "todo"]);
    expect(asked.some((a) => a.system.includes("- followups:"))).toBe(true);
    expect(asked.at(-1)?.text).toContain("Follow-ups:");
    await actions.removeMeeting(id, "live");
  });
});

describe("the document of a 1:1", () => {
  const doc = {
    lang: "en" as const,
    title: "1:1 with Ana",
    day,
    people: ["Ana Levi"],
    summary: "They agreed.",
    items: [
      { kind: "decision" as const, text: "Ship on Friday", who: "", day: "", done: false },
      { kind: "question" as const, text: "Ask about the budget", who: "", day: "", done: false },
    ],
  };
  it("says Agreed and To follow up, and other kinds keep their labels", async () => {
    const { toHtml, toMarkdown } = await import("@/app/meetings/document");
    const one = toMarkdown({ ...doc, oneOnOne: true });
    expect(one).toContain("## Agreed");
    expect(one).toContain("### To follow up");
    expect(one).not.toContain("Decisions");
    expect(one).not.toContain("Open questions");
    expect(toHtml({ ...doc, oneOnOne: true })).toContain("<h2>Agreed</h2>");
    expect(toHtml({ ...doc, oneOnOne: true })).toContain("<h3>To follow up</h3>");

    const team = toMarkdown(doc);
    expect(team).toContain("## Decisions");
    expect(team).toContain("### Open questions");
  });
});

describe("the follow-up list", () => {
  it("shows a team meeting none of the 1:1 points, and a 1:1 only its own person's", async () => {
    const { FollowUp } = await import("@/app/meetings/follow-up");
    const ana = member("Ana Levi");
    const bo = member("Bo Ziv");
    const team = store.addMeeting({ title: "Sprint sync", day, kind: "retro" }, transcript);
    store.addPoint(team, "todo", "Team task zq1");
    const anaMeeting = store.addMeeting(
      { title: "1:1 Ana", day, kind: "oneonone", withId: ana, withName: "Ana Levi" },
      transcript,
    );
    store.addPoint(anaMeeting, "todo", "Ana task zq2", null, memberOf(ana));
    const boMeeting = store.addMeeting(
      { title: "1:1 Bo", day, kind: "oneonone", withId: bo, withName: "Bo Ziv" },
      transcript,
    );
    store.addPoint(boMeeting, "question", "Bo question zq3");

    /** What the list shows for the meeting with this id. */
    const for_ = (id: number) =>
      strings(FollowUp({ title: "From earlier meetings", meeting: store.getMeeting(id) ?? undefined })).join("\n");
    const teamList = for_(team);
    expect(teamList).toContain("Team task zq1");
    expect(teamList).not.toContain("zq2");
    expect(teamList).not.toContain("zq3");

    const anaList = for_(anaMeeting);
    expect(anaList).toContain("Ana task zq2");
    expect(anaList).not.toContain("Team task zq1");
    expect(anaList).not.toContain("zq3");

    const boList = for_(boMeeting);
    expect(boList).toContain("Bo question zq3");
    expect(boList).not.toContain("zq2");
    expect(boList).toContain("To follow up");
    expect(boList).not.toContain("Open questions");
  });

  it("keeps the last team meeting's open changes when a newer meeting is filed as a 1:1", async () => {
    const ana = member("Ana Levi");
    const retro = store.addMeeting({ title: "Retro zq7", day, kind: "retro" }, transcript);
    store.addPoint(retro, "change", "Retro change zq7");
    const later = store.addMeeting({ title: "Sync zq8", day: "2026-01-09", kind: "retro" }, transcript);
    store.addPoint(later, "change", "Later change zq8");
    expect(store.openChanges().map((p) => p.text)).toContain("Later change zq8");

    expect(await actions.editMeeting(later, "1:1 zq8", "oneonone", "live", ana)).toMatchObject({ ok: true });
    const changes = store.openChanges().map((p) => p.text);
    expect(changes).toContain("Retro change zq7");
    expect(changes).not.toContain("Later change zq8");
  });

  it("keeps the last team meeting's open changes when a newer meeting is filed with other teams", async () => {
    const { FollowUp } = await import("@/app/meetings/follow-up");
    const retroA = store.addMeeting({ title: "Retro A zr1", day: "2026-03-01", kind: "retro" }, transcript);
    store.addPoint(retroA, "change", "Retro change zr1");
    const retroB = store.addMeeting({ title: "Retro B zr2", day: "2026-03-02", kind: "retro" }, transcript);
    store.addPoint(retroB, "change", "Refiled change zr2");
    expect(await actions.editMeeting(retroB, "Vendor sync", "outside", "live")).toMatchObject({ ok: true });

    const next = store.addRecording({ title: "Next retro", day: "2026-03-03", kind: "retro" }, 0);
    const forNext = strings(
      FollowUp({ title: "From earlier meetings", meeting: store.getMeeting(next) ?? undefined }),
    ).join("\n");
    expect(forNext).toContain("What to change");
    expect(forNext).toContain("Retro change zr1");
    expect(forNext).not.toContain("Refiled change zr2");

    const forOutside = strings(
      FollowUp({ title: "From earlier meetings", meeting: store.getMeeting(retroB) ?? undefined }),
    ).join("\n");
    expect(forOutside).toContain("Refiled change zr2");
    expect(forOutside).not.toContain("Retro change zr1");
  });
});

describe("Ask Shlomi and Jira drafts", () => {
  it("read nothing from a 1:1 and never send it for drafts", async () => {
    const ana = member("Ana Levi");
    store.addMeeting({ title: "Retro zk1", day, kind: "retro" }, transcript);
    const one = store.addMeeting(
      { title: "1:1 zk4", day, kind: "oneonone", withId: ana, withName: "Ana Levi" },
      { voices: ["S1"], lines: [{ voice: 0, at: 0, text: "secretword zk9" }], seconds: 10 },
    );
    store.addPoint(one, "todo", "Private task zk3", null, memberOf(ana));

    const data = tools.loadData();
    const now = new Date("2026-01-06T10:00:00Z");
    const listed = JSON.stringify(tools.runTool("meetings", {}, data, now));
    expect(listed).toContain("Retro zk1");
    expect(listed).not.toContain("zk4");
    expect(JSON.stringify(tools.runTool("meeting", { id: one }, data, now))).not.toContain("zk3");
    expect(tools.runTool("transcripts", { text: "secretword" }, data, now)).toMatchObject({ total: 0 });
    expect(JSON.stringify(tools.runTool("transcripts", { text: "teamword" }, data, now))).toContain("Retro zk1");
    const tasksSeen = JSON.stringify([
      tools.runTool("tasks", {}, data, now),
      tools.runTool("tasks", { person: "Ana Levi" }, data, now),
    ]);
    expect(tasksSeen).not.toContain("zk3");

    const net = vi.fn();
    expect(await tasks.draftTasks(one, net as never)).toMatchObject({
      ok: false,
      message: "1:1 meetings are not sent for Jira drafts.",
    });
    expect(net).not.toHaveBeenCalled();
  });
});

describe("an old database", () => {
  it("gains the 1:1 columns and keeps its meetings", async () => {
    const old = mkdtempSync(join(tmpdir(), "muster-old-"));
    const file = new DatabaseSync(join(old, "muster.db"));
    file.exec(
      "CREATE TABLE meeting (id INTEGER PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', missed INTEGER NOT NULL DEFAULT 0);" +
        "INSERT INTO meeting (id, title, day, kind) VALUES (1, 'Old retro', '2025-12-01', 'retro');",
    );
    file.close();
    vi.resetModules();
    process.env.MUSTER_DATA_DIR = old;
    const fresh = await import("@/lib/db");
    const handle = fresh.db("live");
    const cols = handle
      .prepare("PRAGMA table_info(meeting)")
      .all()
      .map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["withId", "withName", "unwritten"]));
    expect({ ...handle.prepare("SELECT title, kind, withId, withName FROM meeting WHERE id=1").get() }).toEqual({
      title: "Old retro",
      kind: "retro",
      withId: null,
      withName: "",
    });
    handle.close();
    rmSync(old, { recursive: true, force: true });
  });
});
