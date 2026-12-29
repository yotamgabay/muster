import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Row } from "@/app/meetings/points";
import { assigneeOf, bucketOf, isMe } from "@/lib/meetings/mine";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));

const dir = mkdtempSync(join(tmpdir(), "troop-mine-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let summary: typeof import("@/lib/meetings/summary");

/** A local model that answers every part with `part`, and keeps what it was told. */
let ollama: Server;
let part = "";
const prompts: string[] = [];

beforeAll(async () => {
  ollama = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.method !== "POST" || !body.includes('"messages"')) return res.writeHead(404).end("{}");
    const { messages } = JSON.parse(body);
    prompts.push(messages[0].content);
    const final = JSON.stringify({ summary: "Short.", changes: [] });
    res.end(JSON.stringify({ message: { content: messages[1].content.startsWith("Notes:") ? final : part } }));
  });
  await new Promise<void>((ok) => ollama.listen(0, "127.0.0.1", ok));
  // Read once, when the modules below are first imported.
  process.env.MUSTER_OLLAMA_PORT = String((ollama.address() as AddressInfo).port);
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  summary = await import("@/lib/meetings/summary");
  db.setMode("live");
});
afterAll(() => {
  ollama.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  // Each test starts with no meetings and no lead, so one test's tasks never show in another's buckets.
  db.db().exec("DELETE FROM meeting; DELETE FROM member");
  db.saveSettings({ me: null });
});

const ME = { memberId: null, name: "Dana" };

/** A meeting with one task per owner case: the lead's, someone else's, and nobody's. */
function meetingWithTasks() {
  const id = store.addMeeting(
    { title: "Sprint review", day: "2026-12-28", kind: "retro" },
    { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }], seconds: 10 },
  );
  store.addPoint(id, "todo", "Mine task", null, null, { name: "Dana" });
  store.addPoint(id, "todo", "Their task", null, null, { name: "Omer" });
  store.addPoint(id, "todo", "Nobody task", null, null, null);
  return id;
}
const bucketsByText = () => new Map(store.openTodos().map((p) => [p.text, p.bucket] as const));

describe("ownership rules (pure)", () => {
  it("a suggested voice names nobody, even one that suggests the lead", () => {
    const p = { memberId: null, owner: "" };
    const suggestedMe = { memberId: null, name: "Dana", suggested: true };
    expect(assigneeOf(p, suggestedMe)).toBeNull();
    expect(bucketOf(p, assigneeOf(p, suggestedMe), ME)).toBe("unassigned");
  });

  it("a confirmed voice names its person", () => {
    const p = { memberId: null, owner: "" };
    expect(assigneeOf(p, { memberId: null, name: "Dana", suggested: false })).toEqual({ memberId: null, name: "Dana" });
  });

  it("names match ignoring case and spacing, and nothing is the lead until set", () => {
    expect(isMe({ memberId: null, name: "  dana " }, ME)).toBe(true);
    expect(isMe({ memberId: null, name: "Dana" }, null)).toBe(false);
  });

  it("a task that names a member is matched by member id only", () => {
    expect(isMe({ memberId: 7, name: "Dana" }, { memberId: null, name: "Dana" })).toBe(false);
    expect(isMe({ memberId: 7, name: "Dana" }, { memberId: 7, name: "Old name" })).toBe(true);
  });
});

describe("the lead's tasks", () => {
  it("with the lead set, only their own tasks are mine; others and unnamed ones are separate", () => {
    db.saveSettings({ me: ME });
    meetingWithTasks();
    const b = bucketsByText();
    expect(b.get("Mine task")).toBe("mine");
    expect(b.get("Their task")).toBe("others");
    expect(b.get("Nobody task")).toBe("unassigned");
  });

  it("with the lead unset, nothing is mine unless claimed", () => {
    meetingWithTasks();
    expect([...bucketsByText().values()]).not.toContain("mine");
  });

  it("claiming moves any task to mine; giving one back moves it out", () => {
    db.saveSettings({ me: ME });
    meetingWithTasks();
    const id = (text: string) => store.openTodos().find((p) => p.text === text)?.id ?? -1;
    expect(store.claimPoint(id("Nobody task"), true)).toBe(true);
    expect(bucketsByText().get("Nobody task")).toBe("mine");
    expect(store.claimPoint(id("Mine task"), false)).toBe(true);
    expect(bucketsByText().get("Mine task")).toBe("unassigned");
    expect(store.claimPoint(id("Their task"), true)).toBe(true);
    expect(bucketsByText().get("Their task")).toBe("mine");
  });

  it("saving the lead's name keeps the typed name; blank clears it", async () => {
    expect(await actions.saveMe("Dana", "live")).toMatchObject({ ok: true });
    expect(db.getSettings().me?.name).toBe("Dana");
    expect(await actions.saveMe("", "live")).toMatchObject({ ok: true });
    expect(db.getSettings().me ?? null).toBeNull();
  });

  it("a rename of the lead's member shows the new name, and saving that name keeps the member", async () => {
    const member = {
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    };
    const id = db.saveMember(member);
    db.saveSettings({ me: { memberId: id, name: "Dana" } });
    meetingWithTasks();
    db.db().prepare("UPDATE meeting_point SET memberId=? WHERE text='Mine task'").run(id);
    db.saveMember({ ...member, id, name: "Dana Levi" });
    expect(store.openTodos().find((p) => p.text === "Mine task")).toMatchObject({ bucket: "mine", who: "Dana Levi" });
    expect(await actions.saveMe("Dana Levi", "live")).toMatchObject({ ok: true });
    expect(db.getSettings().me).toMatchObject({ memberId: id, name: "Dana Levi" });
    expect(store.openTodos().find((p) => p.text === "Mine task")).toMatchObject({ bucket: "mine" });
  });

  it("saving the unchanged name while the lead's member is inactive keeps the member", async () => {
    const member = {
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    };
    const id = db.saveMember(member);
    db.saveSettings({ me: { memberId: id, name: "Dana" } });
    meetingWithTasks();
    db.db().prepare("UPDATE meeting_point SET memberId=? WHERE text='Mine task'").run(id);
    db.saveMember({ ...member, id, active: false });
    expect(await actions.saveMe("Dana", "live")).toMatchObject({ ok: true });
    expect(db.getSettings().me).toMatchObject({ memberId: id, name: "Dana" });
    expect(store.openTodos().find((p) => p.text === "Mine task")).toMatchObject({ bucket: "mine" });
  });

  it("namesakes: the lead's name carries their role, and saving that name keeps their member", async () => {
    const base = { groupName: "", focus: 100, jiraAccountId: null, githubLogin: null, active: true };
    db.saveMember({ ...base, name: "Dana", role: "Backend" });
    const qa = db.saveMember({ ...base, name: "Dana", role: "QA" });
    db.saveSettings({ me: { memberId: qa, name: "Dana" } });
    meetingWithTasks();
    db.db().prepare("UPDATE meeting_point SET memberId=? WHERE text='Mine task'").run(qa);
    expect(store.openTodos().find((p) => p.text === "Mine task")).toMatchObject({ bucket: "mine", who: "Dana (QA)" });
    expect(await actions.saveMe("Dana (QA)", "live")).toMatchObject({ ok: true });
    expect(db.getSettings().me).toMatchObject({ memberId: qa });
  });

  it("a task claimed before the lead says who they are keeps its owner's name", () => {
    meetingWithTasks();
    const theirs = store.openTodos().find((p) => p.text === "Their task");
    expect(store.claimPoint(theirs?.id ?? -1, true)).toBe(true);
    expect(store.openTodos().find((p) => p.text === "Their task")).toMatchObject({ bucket: "mine", who: "Omer" });
  });

  it("a summary written again keeps a claimed task once, without a duplicate", () => {
    const id = store.addMeeting(
      { title: "Planning", day: "2026-12-29", kind: "planning" },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }], seconds: 10 },
    );
    const points = [{ kind: "todo" as const, text: "Ship the release", voiceId: null, line: null }];
    store.finishJob("live", id, { summary: "One", missed: 0, points });
    const first = store.listPoints(id).find((p) => p.text === "Ship the release");
    expect(first).toBeDefined();
    store.claimPoint(first?.id ?? -1, true);
    store.finishJob("live", id, { summary: "Two", missed: 0, points });
    expect(store.listPoints(id).filter((p) => p.text === "Ship the release")).toHaveLength(1);
    expect(store.listPoints(id).find((p) => p.text === "Ship the release")?.mine).toBe(true);
  });

  it("transcribing again keeps a claimed or given-back task, with its owner's name", () => {
    const id = store.addMeeting(
      { title: "Retro", day: "2026-12-28", kind: "retro" },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }], seconds: 10 },
    );
    const voice = store.listVoices(id)[0]?.id ?? -1;
    store.nameVoice(voice, { name: "Dana" });
    const todo = (text: string) => ({ kind: "todo" as const, text, voiceId: voice, line: null });
    const points = [todo("Claimed"), todo("Given back"), todo("Untouched")];
    store.finishJob("live", id, { summary: "One", missed: 0, points });
    const pointId = (text: string) => store.listPoints(id).find((p) => p.text === text)?.id ?? -1;
    store.claimPoint(pointId("Claimed"), true);
    store.claimPoint(pointId("Given back"), false);
    const transcript = { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }], seconds: 10 };
    store.saveTranscript("live", id, transcript);
    expect(store.listPoints(id).map((p) => [p.text, p.mine, p.owner, p.voiceId, p.line])).toEqual([
      ["Claimed", true, "Dana", null, null],
      ["Given back", false, "Dana", null, null],
    ]);
  });

  it("the warning for transcribing again leaves out a task claimed with Mine, and keeps one given back", () => {
    db.saveSettings({ me: ME });
    const id = store.addMeeting(
      { title: "Planning", day: "2026-12-29", kind: "planning" },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }], seconds: 10 },
    );
    const voice = store.listVoices(id)[0]?.id ?? -1;
    store.finishJob("live", id, {
      summary: "One",
      missed: 0,
      points: [{ kind: "todo", text: "Summary task", voiceId: voice, line: null }],
    });
    const pointId = store.listPoints(id).find((p) => p.text === "Summary task")?.id ?? -1;
    expect(store.claimPoint(pointId, true)).toBe(true);
    expect(store.ownerWarning(id)).toBe("");
    expect(store.claimPoint(pointId, false)).toBe(true);
    const warning = store.ownerWarning(id);
    expect(warning).toContain("1 task");
    expect(warning).toContain("Speaker 1");
  });
});

describe("the summary names a task's owner only when the meeting says who", () => {
  const people = [
    { memberId: 3, name: "Dana Levi" },
    { memberId: 4, name: "Omer Cohen" },
    { memberId: 5, name: "Omer Ben" },
  ];
  const said = "dana levi will fix the build. omer cohen said so.";

  it("a unique first name of a team member is that member", () => {
    expect(summary.namedOwner("Dana", people, said)).toEqual({ memberId: 3, owner: "Dana Levi" });
  });

  it("several people with one first name name nobody", () => {
    expect(summary.namedOwner("Omer", people, said)).toBeNull();
  });

  it("a name said in the meeting but known to nobody is kept as typed", () => {
    expect(summary.namedOwner("Rami", people, "rami will do it")).toEqual({ memberId: null, owner: "Rami" });
  });

  it("an invented name, a generic word or a speaker number stores no owner", () => {
    expect(summary.namedOwner("Rami", people, "nothing said here")).toBeNull();
    expect(summary.namedOwner("we", people, "we will do it")).toBeNull();
    expect(summary.namedOwner("Speaker 2", people, "speaker 2 will do it")).toBeNull();
    expect(summary.namedOwner("", people, said)).toBeNull();
  });

  it("the lead listed again as a member is still one person", () => {
    const twice = [...people, { memberId: 3, name: "Dana Levi" }];
    expect(summary.namedOwner("Dana", twice, said)).toEqual({ memberId: 3, owner: "Dana Levi" });
  });

  it("a name that is only part of a word was not said; a Hebrew prefix is not part of the name", () => {
    expect(summary.namedOwner("Al", [], "we will do it all")).toBeNull();
    expect(summary.namedOwner("רמי", [], "לתת לרמי")).toEqual({ memberId: null, owner: "רמי" });
  });

  it("asks for that rule, and stores no owner for no name or an invented one", async () => {
    const id = store.addMeeting(
      { title: "Retro", day: "2026-12-28", kind: "retro" },
      {
        voices: ["Speaker 1"],
        lines: [{ voice: 0, at: 0, text: "Noam will write the report, and someone should test it." }],
        seconds: 10,
      },
    );
    part = JSON.stringify({
      notes: "Work was shared.",
      decisions: [],
      todos: [
        { text: "Test it", who: "", line: 1 },
        { text: "Write the report", who: "Noam", line: 1 },
        { text: "Book a room", who: "Zed", line: 1 },
      ],
      problems: [],
    });
    const lines = store.listLines(id).map((l) => ({ ...l, who: "Speaker 1" }));
    const input = { meetingId: id, kind: "retro" as const, model: "ollama:small:4b", lines, fix: false };
    await summary.summarise({ ...input, terms: [], pairs: [], people: [] }, true);
    expect(prompts.join("\n")).toContain("Raising or mentioning a task does not make it the speaker's.");
    const owners = Object.fromEntries(store.listPoints(id).map((p) => [p.text, p.owner]));
    expect(owners).toMatchObject({ "Test it": "", "Write the report": "Noam", "Book a room": "" });
  });
});

/** A team member who is the lead, with a Jira account. */
function leadMember() {
  const id = db.saveMember({
    name: "Dana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "acc-1",
    githubLogin: null,
    active: true,
  });
  db.saveSettings({ me: { memberId: id, name: "Dana" } });
  return id;
}

function elements(node: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n) => elements(n));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

/** The Action items section of a meeting's page: which tasks have a box, its headings, and whether it asks who. */
async function actionItems(id: number) {
  const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
  const { Tabs } = await import("@/components/tabs");
  const { Points } = await import("@/app/meetings/points");
  const { WhoAmI } = await import("@/app/meetings/who-am-i");
  const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
  const tabs = elements(page).find((el) => el.type === Tabs)?.props.tabs as { id: string; content: unknown }[];
  const section = elements(tabs.find((t) => t.id === "summary")?.content).find(
    (el) => el.props.title === "Action items",
  );
  const inside = elements(section?.props.children);
  const lists = inside.filter((el) => el.type === Points);
  const rows = lists.flatMap((el) =>
    (el.props.rows as Row[]).map((r) => ({ ...r, box: el.props.tick === true && r.mine === true })),
  );
  return {
    boxes: rows.filter((r) => r.box).map((r) => r.text),
    who: Object.fromEntries(rows.map((r) => [r.text, r.who])),
    headings: inside.filter((el) => el.type === "h4").map((el) => el.props.children),
    asks: inside.some((el) => el.type === WhoAmI),
  };
}

async function followUp() {
  const { FollowUp } = await import("@/app/meetings/follow-up");
  const html = renderToStaticMarkup(FollowUp({ title: "Next" }) as ReactElement);
  return { html, boxes: html.match(/type="checkbox"/g)?.length ?? 0 };
}

describe("the pages", () => {
  it("give a box to the lead's tasks only, by member, confirmed voice or typed name", async () => {
    const me = leadMember();
    const id = store.addMeeting(
      { title: "Retro", day: "2026-12-28", kind: "retro" },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }], seconds: 10 },
    );
    const voice = store.listVoices(id)[0]?.id ?? -1;
    store.nameVoice(voice, { member: db.listMembers().find((m) => m.id === me) as never });
    store.addPoint(id, "todo", "By voice", voice);
    store.addPoint(id, "todo", "By name", null, null, { name: "dana" });
    store.addPoint(id, "todo", "By member");
    db.db().prepare("UPDATE meeting_point SET memberId=? WHERE text='By member'").run(me);
    store.addPoint(id, "todo", "Their task", null, null, { name: "Omer" });
    store.addPoint(id, "todo", "Nobody task");

    const page = await actionItems(id);
    expect(page.boxes.sort()).toEqual(["By member", "By name", "By voice"]);
    expect(page.headings).toEqual(["Unassigned", "Others"]);
    expect(page.who["Their task"]).toBe("Omer");
    expect(page.asks).toBe(false);

    const { html, boxes } = await followUp();
    expect(boxes).toBe(3);
    const at = ["My to-dos", "By voice", "Unassigned", "Nobody task", "Others", "Their task"].map((t) =>
      html.indexOf(t),
    );
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
  });

  it("ask who the lead is, with no box anywhere, until that is saved", async () => {
    const id = meetingWithTasks();
    const before = await actionItems(id);
    expect(before.boxes).toEqual([]);
    expect(before.asks).toBe(true);
    const next = await followUp();
    expect(next.boxes).toBe(0);
    expect(next.html).toContain("Who are you?");

    await actions.saveMe("Dana", "live");
    const after = await actionItems(id);
    expect(after.boxes).toEqual(["Mine task"]);
    expect(after.asks).toBe(false);
    expect((await followUp()).html).not.toContain("Who are you?");
  });
});

describe("a claim reaches Jira and Ask", () => {
  const claim = (text: string, mine: boolean) =>
    store.claimPoint(store.openTodos().find((p) => p.text === text)?.id ?? -1, mine);

  it("Ask names the lead for a claimed task, and nobody for one given back", async () => {
    const me = leadMember();
    const id = meetingWithTasks();
    claim("Their task", true);
    claim("Mine task", false);
    const tools = await import("@/lib/ask-tools");
    const { answer } = await import("@/lib/ask");
    const now = new Date("2026-12-29T12:00:00");

    const result = tools.runTool("meeting", { id }, tools.loadData(), now);
    const owners = Object.fromEntries("rows" in result ? result.rows.map((r) => [r.text, r.owner]) : []);
    expect(owners).toMatchObject({ "Their task": "Dana", "Mine task": "" });

    const items = answer(
      {
        who: "team",
        what: "tasks",
        period: { start: "2026-12-01", end: "2026-12-31" },
        states: [],
        quietDays: null,
        view: "list",
      },
      tools.loadData(),
      now,
    ).items;
    expect(items.find((i) => i.kind === "task" && i.text === "Their task")).toMatchObject({
      memberId: me,
      who: "Dana",
    });
    expect(items.find((i) => i.kind === "task" && i.text === "Mine task")).toMatchObject({ memberId: null, who: "" });
  });

  it("a Jira draft is assigned to the lead for a claimed task, and to nobody for one given back", async () => {
    leadMember();
    db.saveSettings({
      jiraSite: "acme.atlassian.net",
      jiraEmail: "lead@acme.com",
      jiraProjects: ["APP"],
      llmUrl: "https://llm.example.com",
      summaryModel: "litellm:gpt-test",
    });
    db.setSecret("jiraToken", "secret-token-123");
    db.setSecret("llmKey", "sk-test-key-123");
    db.saveJira({ issues: [], transitions: [], sprints: [], users: [{ source: "jira", id: "acc-1", name: "Dana" }] });
    const id = meetingWithTasks();
    claim("Their task", true);
    claim("Mine task", false);
    const tasks = [1, 2, 3].map((item) => ({ item, title: `T${item}`, details: "", project: "APP", type: "Task" }));
    const replies: Record<string, unknown> = {
      "/model/info": { data: [{ model_name: "gpt-test" }] },
      "/v1/chat/completions": { choices: [{ message: { content: JSON.stringify({ tasks }) } }] },
      "/rest/api/3/project/APP": { name: "The app" },
      "/rest/api/3/mypermissions": { permissions: { CREATE_ISSUES: { havePermission: true } } },
      "/rest/api/3/issue/createmeta/APP/issuetypes": { issueTypes: [{ id: "1", name: "Task" }] },
      "/rest/api/3/issue/createmeta/APP/issuetypes/1": { fields: [{ fieldId: "assignee", name: "assignee" }] },
    };
    vi.stubGlobal("fetch", async (input: string) => {
      const found = replies[new URL(String(input)).pathname];
      return new Response(JSON.stringify(found ?? {}), { status: found ? 200 : 404 });
    });
    try {
      const route = await import("@/app/api/jira-tasks/route");
      const res = await route.POST(
        new Request("http://localhost:4747/api/jira-tasks", {
          method: "POST",
          headers: { host: "localhost:4747", origin: "http://localhost:4747" },
          body: JSON.stringify({ action: "draft", meetingId: id, from: "live" }),
        }),
      );
      const drafts = (await res.json()).drafts as { pointId: number; assignee: string }[];
      const text = new Map(store.listPoints(id).map((p) => [p.id, p.text]));
      expect(Object.fromEntries(drafts.map((d) => [text.get(d.pointId), d.assignee]))).toEqual({
        "Mine task": "",
        "Their task": "acc-1",
        "Nobody task": "",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// Last: it reloads the modules.
describe("a database from before claims", () => {
  it("opens, keeps its points and sorts them by the same rules", async () => {
    db.saveSettings({ me: ME });
    meetingWithTasks();
    db.db("live").exec("ALTER TABLE meeting_point DROP COLUMN mine");
    vi.resetModules();
    const fresh = await import("@/lib/db");
    fresh.setMode("live");
    const freshStore = await import("@/lib/meetings/store");
    expect(Object.fromEntries(freshStore.openTodos().map((p) => [p.text, p.bucket]))).toEqual({
      "Mine task": "mine",
      "Their task": "others",
      "Nobody task": "unassigned",
    });
  });
});
