import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {},
  redirect: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/team",
  useSearchParams: () => new URLSearchParams(),
}));
// Shows what a dialog holds, so the Recently finished list and Manage team are in the markup.
vi.mock("@/components/dialog-button", async () => {
  const { createElement, Fragment } = await import("react");
  return { DialogButton: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children) };
});

const dir = mkdtempSync(join(tmpdir(), "muster-team-namesakes-"));
let db: typeof import("@/lib/db");
let FlowPage: typeof import("@/app/flow/page").default;
let TeamPage: typeof import("@/app/team/page").default;
let MemberForm: typeof import("@/app/team/manage/team-list").MemberForm;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  FlowPage = (await import("@/app/flow/page")).default;
  TeamPage = (await import("@/app/team/page")).default;
  MemberForm = (await import("@/app/team/manage/team-list")).MemberForm;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  // Two people share the name Dana; their roles tell them apart.
  db.saveMember({
    name: "Dana",
    role: "Dev",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
  db.saveMember({
    name: "Dana",
    role: "QA",
    groupName: "",
    focus: 100,
    jiraAccountId: "j2",
    githubLogin: null,
    active: true,
  });
  // One finished ticket each, inside the range.
  const done = (key: string, assigneeId: string) => ({
    key,
    summary: `Work ${key}`,
    type: "Story",
    status: "Done",
    statusCategory: "done",
    assigneeId,
    points: null,
    estimate: 1,
    createdAt: "2026-01-02T10:00:00.000Z",
    resolvedAt: new Date(2026, 0, 6, 10).toISOString(),
    sprintId: null,
    url: "",
  });
  db.saveJira({
    issues: [done("DEV-1", "j1"), done("QA-1", "j2")],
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

describe("namesakes on the Flow page", () => {
  it("tells two Danas apart in the person rows, the bar titles and Recently finished", async () => {
    const html = renderToStaticMarkup(await FlowPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Dana (Dev)");
    expect(html).toContain("Dana (QA)");
    expect(html).not.toContain(">Dana<");
    expect(html).not.toContain("Dana dev:");
    expect(html).not.toContain("Dana review:");
  });
});

describe("namesakes on the Team page", () => {
  it("gives each row its own label", () => {
    const html = renderToStaticMarkup(TeamPage()).replace(/<!-- -->/g, "");
    const rows = html.split("<tr").slice(1);
    const dev = rows.find((r) => r.includes("Dana (Dev)"));
    const qa = rows.find((r) => r.includes("Dana (QA)"));
    expect(dev).toBeDefined();
    expect(qa).toBeDefined();
    expect(dev).not.toContain("Dana (QA)");
    expect(qa).not.toContain("Dana (Dev)");
  });

  it("gives each row in Manage team its label, while the edit form keeps the stored name", () => {
    const html = renderToStaticMarkup(TeamPage()).replace(/<!-- -->/g, "");
    expect(html).toContain("Dana (Dev)");
    expect(html).toContain("Dana (QA)");
    const form = renderToStaticMarkup(
      createElement(MemberForm, {
        member: {
          id: 1,
          name: "Dana",
          role: "Dev",
          groupName: "",
          focus: 100,
          jiraAccountId: "j1",
          githubLogin: null,
          active: true,
        },
        directory: [],
        groups: [],
        pending: false,
        error: null,
        onSave: () => {},
        onCancel: () => {},
      }),
    );
    expect(form).toContain('value="Dana"');
  });
});
