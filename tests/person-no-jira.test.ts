import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/people/1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));
// The Week by week and Recently finished panels sit inside the "All statistics" dialog, which renders nothing while closed.
vi.mock("@/components/dialog-button", () => ({ DialogButton: ({ children }: { children: ReactNode }) => children }));

const dir = mkdtempSync(join(tmpdir(), "muster-person-no-jira-"));
let db: typeof import("@/lib/db");
let Page: typeof import("@/app/people/[id]/page").default;
let ben: number;
let cara: number;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  Page = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ben = db.saveMember({
    name: "Ben",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
  cara = db.saveMember({
    name: "Cara",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j3",
    githubLogin: null,
    active: true,
  });
  // Ana has tickets, so the team has Jira data; Ben and Cara have none.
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

const person = async (id: number) => {
  const page = await Page({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) });
  // React puts comment markers between adjacent text pieces.
  return renderToStaticMarkup(page).replace(/<!-- -->/g, "");
};

describe("person page without a linked Jira account", () => {
  it("says Jira is not linked, never none, for a person with no Jira account", async () => {
    const html = await person(ben);
    expect(html).toContain("Jira not linked");
    expect(html).not.toContain("No finished work yet");
    expect(html).not.toContain("Nothing in progress");
    expect(html).not.toContain("Nothing finished in this range");
    expect(html).not.toContain("0 in this range");
    expect(html).not.toContain("Week by week");
    expect(html).not.toContain("Recently finished");
    expect(html).not.toContain("Not enough finished work");
  });

  it("a linked person with no work keeps the present wording", async () => {
    const html = await person(cara);
    expect(html).not.toContain("Jira not linked");
    expect(html).toContain("No finished work yet");
    expect(html).toContain("Nothing in progress");
  });
});
