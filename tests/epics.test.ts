import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { epicProgress } from "@/lib/epics";
import { SAMPLE_HREF } from "@/lib/sample-link";
import type { Epic, EpicTicket } from "@/lib/types";
import { fetchJira, type JiraConfig } from "../src/lib/sync/jira";

/** Local time in January 2026, as the app reads days. */
const at = (day: number, hour = 9) => new Date(2026, 0, day, hour).toISOString();
const epic = (key: string, statusCategory: Epic["statusCategory"] = "doing"): Epic => ({
  key,
  summary: `Epic ${key}`,
  statusCategory,
  url: `https://acme.atlassian.net/browse/${key}`,
});
const ticket = (
  key: string,
  epicKey: string,
  statusCategory: EpicTicket["statusCategory"],
  finishedAt: string | null = null,
): EpicTicket => ({
  key,
  epicKey,
  summary: key,
  status: statusCategory,
  statusCategory,
  finishedAt,
  url: `https://acme.atlassian.net/browse/${key}`,
});

describe("epicProgress", () => {
  const now = new Date(2026, 0, 20, 12);

  it("counts children by status category, and the last 7 days with today included", () => {
    const [r] = epicProgress(
      [epic("ORB-1")],
      [
        ticket("ORB-11", "ORB-1", "done", at(20, 10)), // today: counted
        ticket("ORB-12", "ORB-1", "done", at(14, 9)), // six days back: counted
        ticket("ORB-13", "ORB-1", "done", at(13, 23)), // seven days back: not counted
        ticket("ORB-14", "ORB-1", "doing"),
        ticket("ORB-15", "ORB-1", "todo"),
        ticket("ORB-16", "ORB-1", "todo"),
        ticket("ORB-99", "ORB-404", "done", at(20, 10)), // no such epic
      ],
      now,
    );
    expect([r!.done, r!.doing, r!.todo, r!.total, r!.recent]).toEqual([3, 1, 2, 6, 2]);
  });

  it("lists planned tickets in progress first, then to do, and finished ones newest first", () => {
    const [r] = epicProgress(
      [epic("ORB-1")],
      [
        ticket("ORB-12", "ORB-1", "todo"),
        ticket("ORB-10", "ORB-1", "todo"),
        ticket("ORB-9", "ORB-1", "doing"),
        ticket("ORB-20", "ORB-1", "done", at(18)),
        ticket("ORB-21", "ORB-1", "done", at(19)),
      ],
      now,
    );
    expect(r!.planned.map((t) => t.key)).toEqual(["ORB-9", "ORB-10", "ORB-12"]);
    expect(r!.finished.map((t) => t.key)).toEqual(["ORB-21", "ORB-20"]);
  });

  it("shows an epic with no children, and puts open epics first, each by key", () => {
    const rows = epicProgress([epic("ORB-10", "done"), epic("ORB-9"), epic("ORB-2"), epic("ORB-30", "done")], [], now);
    expect(rows.map((r) => r.epic.key)).toEqual(["ORB-2", "ORB-9", "ORB-10", "ORB-30"]);
    expect(rows[0]).toMatchObject({ done: 0, doing: 0, todo: 0, total: 0, recent: 0, planned: [], finished: [] });
  });
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const cfg: JiraConfig = {
  site: "acme.atlassian.net",
  email: "lead@acme.com",
  token: "secret-token-123",
  projects: ["ORB"],
  boardId: null,
  historyDays: 90,
};
const storyRaw = {
  id: "500",
  key: "ORB-500",
  fields: {
    summary: "Story",
    issuetype: { name: "Story", hierarchyLevel: 0 },
    status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
    assignee: null,
    created: "2026-01-05T10:00:00.000Z",
    resolutiondate: null,
    updated: "2026-01-06T10:00:00.000Z",
  },
};
const initiativeRaw = {
  ...storyRaw,
  id: "600",
  key: "ORB-600",
  fields: { ...storyRaw.fields, summary: "Initiative", issuetype: { name: "Initiative", hierarchyLevel: 2 } },
};
type Child = {
  key: string;
  parent: string;
  category: "new" | "indeterminate" | "done";
  resolved?: string | null;
  changed?: string | null;
  isEpic?: boolean;
};
const childRaw = (c: Child) => ({
  id: c.key,
  key: c.key,
  fields: {
    summary: c.key,
    issuetype: c.isEpic ? { name: "Epic", hierarchyLevel: 1 } : { name: "Story", hierarchyLevel: 0 },
    status: { name: c.category, statusCategory: { key: c.category } },
    parent: { key: c.parent },
    resolutiondate: c.resolved ?? null,
    statuscategorychangedate: c.changed ?? null,
  },
});
const epicRaw = (key: string) => ({
  id: key,
  key,
  fields: {
    summary: `Epic ${key}`,
    issuetype: { name: "Epic", hierarchyLevel: 1 },
    status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
  },
});

/** Jira's answers for one site: epics (two pages of `epicPage`), children by parent, one story. */
function jiraWith(epics: string[], children: Child[], epicPage = 100) {
  const sent: { jql?: string; fields?: string[] }[] = [];
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const p = url.pathname;
    if (p.endsWith("/myself")) return json({});
    if (p.endsWith("/field")) return json([]);
    if (p.endsWith("/issuetype"))
      return json([
        { id: "10000", name: "Epic", hierarchyLevel: 1 },
        { id: "10001", name: "Story", hierarchyLevel: 0 },
      ]);
    if (p.endsWith("/changelog/bulkfetch")) return json({ issueChangeLogs: [] });
    if (p.endsWith("/multiProjectSearch")) return json([]);
    if (p.endsWith("/search/jql")) {
      const jql = String(body.jql);
      sent.push({ jql, fields: body.fields });
      if (jql.includes("issuetype in")) {
        const page = body.nextPageToken ? epics.slice(epicPage) : epics.slice(0, epicPage);
        return json({
          issues: page.map(epicRaw),
          ...(body.nextPageToken ? { isLast: true } : { nextPageToken: "p2" }),
        });
      }
      if (jql.startsWith("parent in")) {
        const keys = [...jql.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
        return json({ issues: children.filter((c) => keys.includes(c.parent)).map(childRaw), isLast: true });
      }
      return json({ issues: [storyRaw, initiativeRaw], isLast: true });
    }
    return json({}, 500);
  }) as typeof globalThis.fetch;
  return { sent, net: { fetch, sleep: async () => {} } };
}

describe("fetchJira epics", () => {
  it("reads epics and their children, a child finished long ago included, and keeps them out of the issues", async () => {
    const { net } = jiraWith(
      ["ORB-1", "ORB-2"],
      [
        { key: "ORB-11", parent: "ORB-1", category: "done", resolved: "2025-10-01T09:00:00.000Z" },
        // Done with no resolution date: its status change counts.
        { key: "ORB-12", parent: "ORB-1", category: "done", changed: "2026-01-03T09:00:00.000Z" },
        { key: "ORB-13", parent: "ORB-1", category: "indeterminate" },
        { key: "ORB-14", parent: "ORB-1", category: "new" },
        { key: "ORB-15", parent: "ORB-2", category: "new" },
        { key: "ORB-16", parent: "ORB-404", category: "new" }, // not an epic of the sync
        { key: "ORB-18", parent: "ORB-1", category: "new", isEpic: true }, // an epic is never a child
      ],
    );
    const data = await fetchJira(cfg, net);
    expect(data.epics.map((e) => e.key)).toEqual(["ORB-1", "ORB-2"]);
    expect(data.epics[0]).toMatchObject({ statusCategory: "doing", url: "https://acme.atlassian.net/browse/ORB-1" });
    const mine = data.epicTickets.filter((t) => t.epicKey === "ORB-1");
    expect(mine.filter((t) => t.statusCategory === "done")).toHaveLength(2);
    expect(mine.filter((t) => t.statusCategory === "doing")).toHaveLength(1);
    expect(mine.filter((t) => t.statusCategory === "todo")).toHaveLength(1);
    expect(data.epicTickets.map((t) => t.key).sort()).toEqual(["ORB-11", "ORB-12", "ORB-13", "ORB-14", "ORB-15"]);
    expect(data.epicTickets.find((t) => t.key === "ORB-11")?.finishedAt).toBe("2025-10-01T09:00:00.000Z");
    expect(data.epicTickets.find((t) => t.key === "ORB-12")?.finishedAt).toBe("2026-01-03T09:00:00.000Z");
    expect(data.epicTickets.find((t) => t.key === "ORB-13")?.finishedAt).toBeNull();
    expect(data.issues.map((i) => i.key)).toEqual(["ORB-500"]);
  });

  it("asks for the child fields it needs, and batches children 100 epics at a time after paging the epic search", async () => {
    const epics = Array.from({ length: 130 }, (_, i) => `ORB-${i + 1}`);
    const children = epics.map((k, i): Child => ({ key: `ORB-${1000 + i}`, parent: k, category: "new" }));
    const { net, sent } = jiraWith(epics, children);
    const data = await fetchJira(cfg, net);
    expect(data.epics).toHaveLength(130);
    expect(data.epicTickets).toHaveLength(130);
    const epicSearches = sent.filter((s) => s.jql?.includes("issuetype in"));
    expect(epicSearches).toHaveLength(2);
    const childSearches = sent.filter((s) => s.jql?.startsWith("parent in"));
    expect(childSearches).toHaveLength(2);
    expect(childSearches.every((s) => s.jql!.split(",").length <= 100)).toBe(true);
    expect(childSearches[0]?.fields).toContain("statuscategorychangedate");
  });

  it("syncs with no epics and no epic search when the site has no epic issue type", async () => {
    const sent: string[] = [];
    const base = jiraWith([], []).net.fetch;
    const fetch = (async (input: string, init: RequestInit = {}) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/issuetype")) return json([{ id: "10001", name: "Story", hierarchyLevel: 0 }]);
      if (url.pathname.endsWith("/search/jql")) sent.push(String(JSON.parse(String(init.body)).jql));
      return base(input, init);
    }) as typeof globalThis.fetch;
    const data = await fetchJira(cfg, { fetch, sleep: async () => {} });
    expect(data.epics).toEqual([]);
    expect(data.epicTickets).toEqual([]);
    expect(sent.some((jql) => jql.includes("issuetype in"))).toBe(false);
  });
});

describe("epics in the database and sample data", () => {
  const dir = mkdtempSync(join(tmpdir(), "troop-epics-"));
  let db: Awaited<typeof import("@/lib/db")>;
  beforeAll(async () => {
    process.env.MUSTER_DATA_DIR = dir;
    db = await import("@/lib/db");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("replaces the stored epics and their tickets at every sync", () => {
    db.setMode("live");
    const base = { issues: [], transitions: [], sprints: [], users: [] };
    db.saveJira({
      ...base,
      epics: [epic("ORB-1"), epic("ORB-2")],
      epicTickets: [ticket("ORB-11", "ORB-1", "done", at(10)), ticket("ORB-12", "ORB-1", "todo")],
    });
    db.saveJira({ ...base, epics: [epic("ORB-1")], epicTickets: [ticket("ORB-13", "ORB-1", "doing")] });
    expect(db.listEpics().map((e) => e.key)).toEqual(["ORB-1"]);
    expect(db.listEpicTickets().map((t) => t.key)).toEqual(["ORB-13"]);
    expect(db.getSettings().epicsSynced).toBe(true);
    expect(db.listIssues()).toEqual([]);
  });

  it("seeds three sample epics with planned and finished tickets, each linking to the sample dialog", () => {
    db.setMode("demo");
    const epics = db.listEpics();
    expect(epics).toHaveLength(3);
    const rows = epicProgress(epics, db.listEpicTickets(), new Date());
    for (const r of rows) {
      expect(r.planned.length).toBeGreaterThan(0);
      expect(r.finished.length).toBeGreaterThan(0);
      expect(r.epic.url).toBe(SAMPLE_HREF);
    }
    expect(db.listEpicTickets().every((t) => t.url === SAMPLE_HREF)).toBe(true);
  });
});
