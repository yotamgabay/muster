import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type DraftAnswer, type DraftCard, fill, similar, toAdf } from "@/lib/tasks";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/meetings/ollama", async (original) => ({
  ...(await original<typeof import("@/lib/meetings/ollama")>()),
  localModels: async () => null,
}));

const base = {
  title: "Fix login",
  details: "Users are logged out early",
  meeting: "Sprint sync",
  date: "2026-12-28",
  owner: "Dana",
};

describe("fill", () => {
  it("fills the default description template", () => {
    expect(fill("{details}\n\n{meeting}, {date}", base)).toBe("Users are logged out early\n\nSprint sync, 2026-12-28");
  });

  it("drops a blank value with its separator", () => {
    expect(fill("{details}\n\n{meeting}, {date}", { ...base, details: "", date: "" })).toBe("Sprint sync");
  });

  it("keeps unknown placeholders as written", () => {
    expect(fill("{title} {nope}", base)).toBe("Fix login {nope}");
  });

  it("does not fill a placeholder that a value contains", () => {
    expect(fill("{title}", { ...base, title: "{owner}" })).toBe("{owner}");
  });

  it("keeps Hebrew text as it is", () => {
    expect(fill("{title} - {owner}", { ...base, title: "לתקן התחברות", owner: "דנה" })).toBe("לתקן התחברות - דנה");
  });

  it("drops the brackets around a blank value", () => {
    expect(fill("[{owner}] {title}", { ...base, owner: "" })).toBe("Fix login");
    expect(fill("{title} ({owner}, {date})", { ...base, owner: "", date: "" })).toBe("Fix login");
    expect(fill("[{owner}] {title}", base)).toBe("[Dana] Fix login");
    expect(fill("{title}", { ...base, title: "Fix main() and []", owner: "" })).toBe("Fix main() and []");
  });

  it("drops the dash or colon tied to a blank value, and keeps the values' own punctuation", () => {
    const none = { ...base, owner: "" };
    expect(fill("{title} - {owner}", none)).toBe("Fix login");
    expect(fill("{owner}: {title}", none)).toBe("Fix login");
    expect(fill("{owner} — {title}", none)).toBe("Fix login");
    expect(fill("{title} - [{owner}]", none)).toBe("Fix login");
    expect(fill("{title} - {owner} - {date}", none)).toBe("Fix login - 2026-12-28");
    expect(fill("- {title}", none)).toBe("- Fix login");
    expect(fill("{title} ({owner} - {date})", none)).toBe("Fix login (2026-12-28)");
    expect(fill("[{owner}:] {title}", none)).toBe("Fix login");
    expect(fill("{title}", { ...base, title: "Fix a | b;" })).toBe("Fix a | b;");
  });

  it("drops the comma tied to a blank value inside brackets", () => {
    expect(fill("{title} ({owner}, {date})", { ...base, owner: "" })).toBe("Fix login (2026-12-28)");
    expect(fill("{title} ({owner}, {date})", { ...base, date: "" })).toBe("Fix login (Dana)");
    expect(fill("{title} ({date}, {owner}, {meeting})", { ...base, owner: "" })).toBe(
      "Fix login (2026-12-28, Sprint sync)",
    );
    expect(fill("{title} ({owner}, {date})", { ...base, title: "Fix (, ) parsing", date: "" })).toBe(
      "Fix (, ) parsing (Dana)",
    );
  });
});

describe("similar", () => {
  const open = [
    { key: "APP-1", summary: "Fix login bug" },
    { key: "APP-2", summary: "Update the docs" },
  ];

  it("flags an open ticket that shares most words", () => {
    expect(similar("Fix login bug on mobile", open)).toBe("APP-1");
  });

  it("does not flag one shared word", () => {
    expect(similar("Fix login", [{ key: "APP-2", summary: "Fix docs" }])).toBe("");
  });

  it("matches Hebrew words with and without a prefix letter", () => {
    expect(similar("התחברות לבדיקה", [{ key: "APP-9", summary: "בדיקה של התחברות" }])).toBe("APP-9");
  });

  it("returns nothing when no open ticket is given", () => {
    expect(similar("Fix login bug", [])).toBe("");
  });
});

describe("toAdf", () => {
  it("makes one paragraph per line and an empty paragraph for a blank line", () => {
    expect(toAdf("a\n\nb")).toEqual({
      type: "doc",
      version: 1,
      content: [
        { type: "paragraph", content: [{ type: "text", text: "a" }] },
        { type: "paragraph", content: [] },
        { type: "paragraph", content: [{ type: "text", text: "b" }] },
      ],
    });
  });

  it("gives an empty document one empty paragraph", () => {
    expect(toAdf("")).toEqual({ type: "doc", version: 1, content: [{ type: "paragraph", content: [] }] });
  });
});

describe("Jira tasks from a meeting", () => {
  const dir = mkdtempSync(join(tmpdir(), "muster-jira-tasks-"));
  let db: typeof import("@/lib/db");
  let store: typeof import("@/lib/meetings/store");
  let route: typeof import("@/app/api/jira-tasks/route");
  let settings: typeof import("@/app/settings/actions");

  /** What the fake Jira and LiteLLM answer, changed by each test. */
  let tasks: unknown[] = [];
  let post: () => Response;
  let search: () => Response;
  let project: () => Response;
  let chat: () => Response;
  let fields: object[] = [];
  let posted: { fields: Record<string, unknown> }[] = [];
  let calls: string[] = [];

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fakeFetch = async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const p = url.pathname;
    calls.push(`${init.method ?? "GET"} ${p}`);
    if (p === "/model/info") return json({ data: [{ model_name: "gpt-test" }] });
    if (p === "/v1/chat/completions") return chat();
    if (p === "/rest/api/3/issue") {
      posted.push(JSON.parse(String(init.body)));
      return post();
    }
    if (p === "/rest/api/3/search/jql") return search();
    if (p === "/rest/api/3/project/APP") return project();
    if (p === "/rest/api/3/mypermissions") return json({ permissions: { CREATE_ISSUES: { havePermission: true } } });
    if (p === "/rest/api/3/issue/createmeta/APP/issuetypes")
      return json({
        issueTypes: [
          { id: "1", name: "Task" },
          { id: "2", name: "Sub-task", subtask: true },
          { id: "3", name: "Initiative", hierarchyLevel: 2 },
        ],
      });
    if (p === "/rest/api/3/issue/createmeta/APP/issuetypes/1") return json({ fields });
    return json({}, 404);
  };

  const issue = (key: string, summary: string, statusCategory: "todo" | "done") => ({
    key,
    summary,
    type: "Task",
    status: statusCategory,
    statusCategory,
    assigneeId: null,
    points: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    resolvedAt: null,
    sprintId: null,
    url: `https://acme.atlassian.net/browse/${key}`,
    updatedAt: null,
    estimate: null,
    estimateText: null,
  });

  beforeAll(async () => {
    process.env.MUSTER_DATA_DIR = dir;
    db = await import("@/lib/db");
    store = await import("@/lib/meetings/store");
    route = await import("@/app/api/jira-tasks/route");
    settings = await import("@/app/settings/actions");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  beforeEach(() => {
    db.setMode("live");
    db.saveSettings({
      jiraSite: "acme.atlassian.net",
      jiraEmail: "lead@acme.com",
      jiraProjects: ["APP"],
      llmUrl: "https://llm.example.com",
      summaryModel: "litellm:gpt-test",
    });
    db.setSecret("jiraToken", "secret-token-123");
    db.setSecret("llmKey", "sk-test-key-123");
    db.saveJira({
      issues: [issue("APP-1", "Fix login bug", "todo"), issue("APP-2", "Update the release notes", "done")],
      transitions: [],
      sprints: [],
      users: [{ source: "jira", id: "acc-1", name: "Dana" }],
    });
    tasks = [];
    posted = [];
    calls = [];
    fields = ["summary", "description", "assignee", "duedate", "labels"].map((fieldId) => ({
      fieldId,
      name: fieldId,
      required: fieldId === "summary",
    }));
    post = () => json({ key: "APP-10" }, 201);
    search = () => json({ issues: [], isLast: true });
    project = () => json({ name: "The app" });
    chat = () => json({ choices: [{ message: { content: JSON.stringify({ tasks }) } }] });
    vi.stubGlobal("fetch", fakeFetch);
  });
  afterEach(() => vi.unstubAllGlobals());

  const meeting = (...texts: string[]) => {
    const id = store.addMeeting(
      { title: "Planning", day: "2026-03-02", kind: "planning" },
      { seconds: 1, voices: [], lines: [] },
    );
    for (const text of texts) store.addPoint(id, "todo", text);
    return { id, points: store.listPoints(id).map((p) => p.id) };
  };

  async function send(body: object, origin = "http://localhost:4747") {
    const res = await route.POST(
      new Request("http://localhost:4747/api/jira-tasks", {
        method: "POST",
        headers: { host: "localhost:4747", origin },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: await res.json() };
  }
  const draft = (pointId: number, patch: object = {}) => ({
    pointId,
    title: "Edited title",
    body: "first\n\nsecond",
    project: "APP",
    type: "Task",
    assignee: "acc-1",
    due: "2026-03-09",
    ...patch,
  });
  const create = async (meetingId: number, ...drafts: object[]) =>
    (await send({ action: "create", meetingId, from: "live", drafts })).body;
  const writes = () => calls.filter((c) => c === "POST /rest/api/3/issue").length;
  const age = () =>
    db.db("live").prepare("UPDATE jira_task SET attemptedAt=? WHERE key=''").run("2026-01-01T00:00:00.000Z");

  it("drafts without writing to Jira and drops what the model got wrong", async () => {
    const dana = db.saveMember({
      name: "Dana",
      role: "",
      focus: 100,
      jiraAccountId: "acc-1",
      githubLogin: null,
      active: true,
      groupName: "",
    });
    const { id } = meeting("Fix login bug on mobile by 2026-03-05", "Buy milk");
    db.db("live").prepare("UPDATE meeting_point SET memberId=? WHERE meetingId=? AND text LIKE 'Fix%'").run(dana, id);
    const good = { item: 1, title: "Fix login bug on mobile", details: "d", project: "NOPE", type: "Epic" };
    tasks = [{ ...good, duplicateOf: "XX-1" }, { ...good, title: "Again" }, { item: 9, title: "Unknown" }, "junk"];
    const answer = (await send({ action: "draft", meetingId: id, from: "live" })).body as DraftAnswer;
    expect(answer.drafts).toHaveLength(1);
    expect(answer.drafts[0]).toMatchObject({
      title: "Fix login bug on mobile",
      project: "APP",
      type: "Task",
      assignee: "acc-1",
      due: "2026-03-05",
      duplicate: "APP-1",
    });
    expect(answer.projects).toEqual([{ key: "APP", name: "The app", types: ["Task"] }]);
    expect(writes()).toBe(0);
    db.db("live").prepare("DELETE FROM member").run();
  });

  it("does not flag a done ticket", async () => {
    const { id } = meeting("Update the release notes");
    tasks = [{ item: 1, title: "Update the release notes", details: "", project: "APP", type: "Task" }];
    const answer = (await send({ action: "draft", meetingId: id, from: "live" })).body as DraftAnswer;
    expect((answer.drafts[0] as DraftCard).duplicate).toBe("");
  });

  it("keeps the sent cards when the model fails", async () => {
    const { id, points } = meeting("Do it", "Other");
    const [point = 0] = points;
    post = () => json({}, 500);
    await create(id, draft(point));
    // 400, not 500: a server error is retried with real waits.
    chat = () => json({}, 400);
    const answer = (await send({ action: "draft", meetingId: id, from: "live" })).body as DraftAnswer;
    expect(answer.ok).toBe(false);
    expect(answer.message).not.toBe("");
    expect(answer.drafts).toMatchObject([{ pointId: point, title: "Edited title", pending: true }]);
    expect(answer.projects).toEqual([{ key: "APP", name: "The app", types: ["Task"] }]);
  });

  it("keeps the sent cards when no project can be read", async () => {
    const { id, points } = meeting("Do it");
    const [point = 0] = points;
    post = () => json({}, 500);
    await create(id, draft(point));
    // 400, not 500: a server error is retried with real waits.
    project = () => json({}, 400);
    const answer = (await send({ action: "draft", meetingId: id, from: "live" })).body as DraftAnswer;
    expect(answer.ok).toBe(false);
    expect(answer.message).not.toBe("");
    expect(answer.problem).toBe("");
    expect(answer.drafts).toMatchObject([
      { pointId: point, title: "Edited title", pending: true, project: "APP", type: "Task" },
    ]);
    expect(answer.projects).toEqual([{ key: "APP", name: "APP", types: ["Task"] }]);
    expect(calls).not.toContain("POST /v1/chat/completions");
    age();
    const labels = posted[0]?.fields.labels as string[];
    search = () => json({ issues: [{ key: "APP-7", fields: { labels } }], isLast: true });
    const found = await create(id, ...answer.drafts);
    expect(found.results[0]).toMatchObject({ ok: true, key: "APP-7" });
    expect(writes()).toBe(1);
  });

  it("creates once, with what the lead edited", async () => {
    const { id, points } = meeting("Do it");
    const [point = 0] = points;
    const first = await create(id, draft(point));
    expect(first.results[0]).toMatchObject({ ok: true, key: "APP-10" });
    expect(posted[0]?.fields).toMatchObject({
      project: { key: "APP" },
      issuetype: { id: "1" },
      summary: "Edited title",
      description: toAdf("first\n\nsecond"),
      assignee: { accountId: "acc-1" },
      duedate: "2026-03-09",
    });
    expect(store.taskMarks(id)[0]).toMatchObject({ key: "APP-10", url: "https://acme.atlassian.net/browse/APP-10" });
    expect(db.listIssues().some((i) => i.key === "APP-10")).toBe(true);
    const second = await create(id, draft(point));
    expect(second.results[0]).toMatchObject({ ok: true, key: "APP-10" });
    expect(writes()).toBe(1);
  });

  it("finds the ticket after a lost answer instead of creating another", async () => {
    const { id, points } = meeting("Do it");
    const [point = 0] = points;
    post = () => json({}, 500);
    expect((await create(id, draft(point))).results[0].message).toContain("may have been created");
    expect((await create(id, draft(point))).results[0].ok).toBe(false);
    age();
    search = () => json({}, 400);
    expect((await create(id, draft(point))).results[0].message).toContain("nothing was sent");
    const labels = posted[0]?.fields.labels as string[];
    expect(labels[0]).toMatch(/^troop-[0-9a-f]{16}$/);
    search = () => json({ issues: [{ key: "APP-7", fields: { labels } }], isLast: true });
    expect((await create(id, draft(point))).results[0]).toMatchObject({ ok: true, key: "APP-7" });
    expect(writes()).toBe(1);
  });

  it("sends exactly once more when the lost ticket is not there", async () => {
    const { id, points } = meeting("Do it");
    const [point = 0] = points;
    post = () => {
      throw new DOMException("timed out", "TimeoutError");
    };
    await create(id, draft(point));
    age();
    post = () => json({ key: "APP-11" }, 201);
    expect((await create(id, draft(point))).results[0]).toMatchObject({ ok: true, key: "APP-11" });
    expect(writes()).toBe(2);
    expect(posted[1]?.fields.labels).toEqual(posted[0]?.fields.labels);
  });

  it("sends one ticket for two requests at the same time", async () => {
    const { id, points } = meeting("Do it");
    const [point = 0] = points;
    await Promise.all([create(id, draft(point)), create(id, draft(point))]);
    expect(writes()).toBe(1);
  });

  it("leaves no mark when Jira refuses, and never repeats a send", async () => {
    const { id, points } = meeting("Do it");
    const [point = 0] = points;
    post = () => json({}, 403);
    expect((await create(id, draft(point))).results[0].message).toBe(
      "Your Jira token may not create tickets in APP. It needs the Create issues permission (scope write:jira-work).",
    );
    post = () => json({}, 429);
    await create(id, draft(point));
    expect(writes()).toBe(2);
    fields = [...fields, { fieldId: "customfield_1", name: "Team", required: true }];
    expect((await create(id, draft(point))).results[0].message).toBe(
      "Jira requires Team for Task in APP. Choose another type or create it in Jira.",
    );
    expect(writes()).toBe(2);
    expect(store.taskMarks(id)).toEqual([]);
  });

  it("names the fields in a refusal instead of their ids", async () => {
    const { id, points } = meeting("Do it");
    const [point = 0] = points;
    fields = [...fields, { fieldId: "customfield_1", name: "Team", required: false }];
    post = () =>
      json(
        {
          errorMessages: ["Field 'customfield_1' cannot be set."],
          errors: { customfield_1: "Team is required.", customfield_999: "Bad." },
        },
        400,
      );
    expect((await create(id, draft(point))).results[0].message).toBe(
      "Jira did not accept it. Field 'Team' cannot be set. Team: Team is required. customfield_999: Bad.",
    );
    expect(writes()).toBe(1);
  });

  it("keeps a sent point through a new summary and a new transcript", async () => {
    const { id } = meeting();
    const result = {
      summary: "s",
      missed: 0,
      points: [{ kind: "todo" as const, text: "Same", voiceId: null, line: null }],
    };
    store.finishJob("live", id, result);
    const [point] = store.listPoints(id);
    await create(id, draft(point?.id ?? 0));
    store.finishJob("live", id, result);
    expect(store.listPoints(id).map((p) => p.id)).toEqual([point?.id]);
    store.saveTranscript("live", id, { seconds: 1, voices: [], lines: [] });
    expect(store.listPoints(id).map((p) => p.id)).toEqual([point?.id]);
  });

  it("refuses a foreign origin, a stale page, an unknown project and another meeting's point", async () => {
    const { id, points } = meeting("Do it");
    const other = meeting("Other");
    const [point = 0] = points;
    const body = { action: "create", meetingId: id, from: "live", drafts: [draft(point)] };
    expect((await send(body, "http://evil.example")).status).toBe(403);
    expect((await send({ ...body, from: "demo" })).body.ok).toBe(false);
    expect((await create(id, draft(point, { project: "WEB" }))).ok).toBe(false);
    expect((await create(id, draft(other.points[0] ?? 0))).ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("saves the settings", async () => {
    const form = new FormData();
    const saved = {
      how: "Short",
      title: "[מטינג] {title}",
      body: "{details}",
      project: "APP",
      type: "Bug",
      lang: "he",
    };
    for (const [k, v] of Object.entries(saved)) form.set(k, v);
    expect((await settings.saveTaskSettings("live", form)).ok).toBe(true);
    expect(db.getSettings("live")).toMatchObject({ taskTitle: "[מטינג] {title}", taskType: "Bug", taskLang: "he" });
    db.saveSettings({ taskHow: "", taskTitle: "{title}", taskType: "Task", taskLang: "meeting" });
  });

  it("uses no network at all on sample data", async () => {
    db.setMode("demo");
    const id = store.listMeetings()[0]?.id ?? 0;
    const answer = (await send({ action: "draft", meetingId: id, from: "demo" })).body as DraftAnswer;
    expect(answer.drafts.length).toBeGreaterThan(0);
    const refused = await send({ action: "create", meetingId: id, from: "demo", drafts: answer.drafts });
    expect(refused.body.ok).toBe(false);
    expect(calls).toEqual([]);
  });
});
