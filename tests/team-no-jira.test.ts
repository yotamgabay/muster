import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  redirect: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/team",
  useSearchParams: () => new URLSearchParams(),
}));
// Leaves out the Manage team dialog, so the only words are the screen's own.
vi.mock("@/components/dialog-button", () => ({ DialogButton: () => null }));

const dir = mkdtempSync(join(tmpdir(), "muster-team-no-jira-"));
let db: typeof import("@/lib/db");
let Page: typeof import("@/app/team/page").default;
let ben: number;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  Page = (await import("@/app/team/page")).default;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const member = (name: string, jiraAccountId: string | null) =>
    db.saveMember({ name, role: "", groupName: "", focus: 100, jiraAccountId, githubLogin: null, active: true });
  ben = member("Ben", null);
  // Ana has a ticket in progress, so the team has Jira data.
  member("Ana", "j1");
  db.saveJira({
    issues: [
      {
        key: "WEB-1",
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
      },
    ],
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

describe("the Team screen without a linked Jira account", () => {
  it("says Jira is not linked, and nothing about what is left", async () => {
    const page = await Page({ searchParams: Promise.resolve({ person: String(ben) }) });
    const html = renderToStaticMarkup(page).replace(/<!-- -->/g, "");
    expect(html).toContain("Jira not linked");
    expect(html).not.toContain("tickets left");
    expect(html).not.toContain("WEB-1");
  });
});
