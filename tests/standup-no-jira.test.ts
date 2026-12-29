import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Issue, PullRequest } from "@/lib/types";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/standup/copy", () => ({ CopyButton: () => null }));

const dir = mkdtempSync(join(tmpdir(), "muster-standup-no-jira-"));
let db: typeof import("@/lib/db");
let brief: typeof import("@/lib/brief");
let StandupPage: typeof import("@/app/standup/page").default;

/** Wednesday 7 January 2026, mid-morning: a working day. The last working day is Tuesday 6 January. */
const NOW = new Date(2026, 0, 7, 10);
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  brief = await import("@/lib/brief");
  StandupPage = (await import("@/app/standup/page")).default;
  db.setMode("live");
  db.saveSettings({ githubRepos: ["acme/app"] });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
  db.saveMember({
    name: "Ben",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: "ben",
    active: true,
  });
  // Ana has a ticket under way, so the page has Jira data and any "No tracked work" can only come from Ben.
  db.saveJira({
    issues: [issue("WEB-1")],
    transitions: [],
    sprints: [],
    users: [],
    historyDays: 90,
  });
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const standup = async () => renderToStaticMarkup(await StandupPage());
const copied = () => brief.standupText(brief.standup(db.loadSnapshot(), NOW), "2026-01-07");

function issue(key: string, over: Partial<Issue> = {}): Issue {
  return {
    key,
    summary: "Thing",
    type: "Story",
    status: "In Progress",
    statusCategory: "doing",
    assigneeId: "j1",
    points: null,
    estimate: 1,
    createdAt: "2026-01-02T10:00:00.000Z",
    resolvedAt: null,
    sprintId: null,
    url: "",
    ...over,
  };
}

function pull(n: number, over: Partial<PullRequest> = {}): PullRequest {
  return {
    id: `a/b#${n}`,
    repo: "a/b",
    number: n,
    title: `Add cache ${n}`,
    author: "ben",
    createdAt: at(6),
    firstReviewAt: null,
    mergedAt: null,
    closedAt: null,
    additions: 1,
    deletions: 1,
    draft: false,
    issueKey: null,
    url: "u",
    ...over,
  };
}

describe("Standup for a person with no linked Jira account", () => {
  it("the card says Jira not linked, never No tracked work", async () => {
    const html = await standup();
    expect(html).toContain("Jira not linked");
    expect(html).not.toContain("No tracked work");
  });

  it("the copied text says Jira not linked under that person's name", () => {
    const text = copied();
    expect(text).toContain("Ben\n- Jira not linked");
    expect(text).not.toContain("No tracked work");
  });

  it("shows a pull request opened since the last working day, with Jira not linked", async () => {
    db.saveGithub({ pulls: [pull(7)], users: [] });
    const html = await standup();
    expect(html).toContain("Add cache 7");
    expect(html).toContain("Jira not linked");
    expect(copied()).toContain("Ben\n- Opened pull request: Add cache 7\n- Jira not linked");
  });
});
