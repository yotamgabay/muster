import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {},
  redirect: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/team",
  useSearchParams: () => new URLSearchParams(),
}));
// Leaves out the Manage team dialog, so the only rows are the team list's.
vi.mock("@/components/dialog-button", () => ({ DialogButton: () => null }));

const dir = mkdtempSync(join(tmpdir(), "muster-team-no-jira-"));
let db: typeof import("@/lib/db");
let Page: typeof import("@/app/team/page").default;
let PersonSummary: typeof import("@/app/team/team-table").PersonSummary;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  Page = (await import("@/app/team/page")).default;
  PersonSummary = (await import("@/app/team/team-table")).PersonSummary;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  db.saveMember({
    name: "Ben",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
  db.saveMember({
    name: "Cara",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j3",
    githubLogin: null,
    active: true,
  });
  // Ana has a ticket in progress, so the team has Jira data.
  db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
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

describe("team list without a linked Jira account", () => {
  it("says Jira is not linked, never nothing in progress, for a person with no Jira account", async () => {
    const page = await Page();
    const html = renderToStaticMarkup(page).replace(/<!-- -->/g, "");
    const rows = html.split("<tr").slice(1);
    const ben = rows.find((r) => r.includes("Ben"));
    const cara = rows.find((r) => r.includes("Cara"));
    expect(ben).toBeDefined();
    expect(ben).not.toContain("Nothing in progress");
    expect(ben).toContain(">Jira not linked<");
    expect(cara).toBeDefined();
    expect(cara).toContain("Nothing in progress");
  });

  it("the person drawer says Jira is not linked, never nothing in progress, when Jira is not linked", () => {
    const html = renderToStaticMarkup(
      createElement(PersonSummary, {
        row: {
          id: 1,
          name: "Ben",
          role: "",
          status: null,
          doing: null,
          usual: "Jira not linked",
          days: null,
          notes: 0,
        },
        hasWork: true,
      }),
    );
    // As text: the usual-time title says the same words.
    expect(html).toContain(">Jira not linked<");
    expect(html).not.toContain("Nothing in progress");
  });
});
