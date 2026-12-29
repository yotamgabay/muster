import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// A static render cannot click Delete, so TeamList's second empty state, `deleting`, is set from here.
const pick = vi.hoisted(() => ({ deleting: null as number | null, nulls: 0 }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (init: unknown) => {
      // Always call the real hook, so the hook order is the same on every render.
      const state = react.useState(init);
      if (pick.deleting !== null && init === null && ++pick.nulls === 2) return [pick.deleting, () => {}];
      return state;
    },
  };
});
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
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
let PresencePage: typeof import("@/app/presence/page").default;
let TeamPage: typeof import("@/app/team/page").default;
let MemberForm: typeof import("@/app/team/manage/team-list").MemberForm;
let TeamList: typeof import("@/app/team/manage/team-list").TeamList;
let PersonPage: typeof import("@/app/people/[id]/page").default;
let generateMetadata: typeof import("@/app/people/[id]/page").generateMetadata;
let submitMember: typeof import("@/app/team/actions").submitMember;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  FlowPage = (await import("@/app/flow/page")).default;
  PresencePage = (await import("@/app/presence/page")).default;
  TeamPage = (await import("@/app/team/page")).default;
  ({ MemberForm, TeamList } = await import("@/app/team/manage/team-list"));
  ({ default: PersonPage, generateMetadata } = await import("@/app/people/[id]/page"));
  ({ submitMember } = await import("@/app/team/actions"));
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
    statusCategory: "done" as const,
    assigneeId,
    points: null,
    estimate: 1,
    createdAt: "2026-01-02T10:00:00.000Z",
    resolvedAt: new Date(2026, 0, 6, 10).toISOString(),
    sprintId: null,
    url: "",
  });
  // Each ticket gets a dev and a review stretch, so both bar segments draw and carry a title.
  const moves = (issueKey: string) => [
    { issueKey, at: new Date(2026, 0, 5, 10).toISOString(), from: "To Do", to: "In Progress" },
    { issueKey, at: new Date(2026, 0, 5, 15).toISOString(), from: "In Progress", to: "In Review" },
    { issueKey, at: new Date(2026, 0, 6, 10).toISOString(), from: "In Review", to: "Done" },
  ];
  db.saveJira({
    issues: [done("DEV-1", "j1"), done("QA-1", "j2")],
    transitions: [...moves("DEV-1"), ...moves("QA-1")],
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
    for (const who of ["Dana (Dev)", "Dana (QA)"]) {
      expect(html).toContain(`title="${who} dev: `);
      expect(html).toContain(`title="${who} review: `);
      expect(html).toContain(`aria-label="${who}: median dev `);
    }
  });
});

describe("namesakes on the Presence page", () => {
  it("tells two Danas apart in the roll call", async () => {
    const html = renderToStaticMarkup(await PresencePage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Dana (Dev)");
    expect(html).toContain("Dana (QA)");
    expect(html).not.toContain(">Dana<");
  });
});

describe("namesakes on the Team page", () => {
  it("gives each row its own label", async () => {
    const html = renderToStaticMarkup(await TeamPage({})).replace(/<!-- -->/g, "");
    const rows = html.match(/<a [^>]*href="\/team\?person=\d+"[^>]*>.*?<\/a>/g) ?? [];
    const dev = rows.find((r) => r.includes("Dana (Dev)"));
    const qa = rows.find((r) => r.includes("Dana (QA)"));
    expect(dev).toBeDefined();
    expect(qa).toBeDefined();
    expect(dev).not.toContain("Dana (QA)");
    expect(qa).not.toContain("Dana (Dev)");
  });

  it("gives each row in Manage team and its delete question the label, while the edit form keeps the stored name", () => {
    // Rendered alone: on the whole page the table's rows would already hold both labels.
    const members = db.listMembers();
    pick.deleting = members.find((m) => m.role === "QA")?.id ?? null;
    pick.nulls = 0;
    const list = renderToStaticMarkup(createElement(TeamList, { members, directory: [], mode: "live" }));
    pick.deleting = null;
    expect(list).toContain(">Dana (Dev)</a>");
    expect(list).toContain(">Dana (QA)</a>");
    expect(list).not.toContain(">Dana<");
    expect(list).toContain('aria-label="Delete Dana (QA)"');
    expect(list).toContain("Delete Dana (QA)?");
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

describe("namesakes on the person page", () => {
  it("names the QA Dana in the tab title, the heading and the Trends legend", async () => {
    const id = String(db.listMembers().find((m) => m.role === "QA")?.id);
    const params = Promise.resolve({ id });
    const searchParams = Promise.resolve({});
    expect((await generateMetadata({ params, searchParams })).title).toBe("Dana (QA)");
    const html = renderToStaticMarkup(await PersonPage({ params, searchParams }));
    expect(html).toContain("Dana (QA)");
    expect(html).not.toContain(">Dana<");
  });
});

describe("namesakes in the already linked errors", () => {
  const newMember = { name: "Sam", role: "", focus: 100, jiraAccountId: "", githubLogin: "", groupName: "" };

  it("names the holder of a Jira account", async () => {
    const result = await submitMember({ ...newMember, jiraAccountId: "j2" }, "live");
    expect(result).toEqual({ ok: false, error: "That Jira account is already linked to Dana (QA)." });
  });

  it("names the holder of a GitHub login", async () => {
    const qa = db.listMembers().find((m) => m.role === "QA");
    if (!qa) throw new Error("the QA Dana is missing");
    db.saveMember({ ...qa, githubLogin: "dana-qa" });
    try {
      const result = await submitMember({ ...newMember, githubLogin: "dana-qa" }, "live");
      expect(result).toEqual({ ok: false, error: "That GitHub login is already linked to Dana (QA)." });
    } finally {
      db.saveMember({ ...qa, githubLogin: null });
    }
  });
});
