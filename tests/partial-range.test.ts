import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/flow",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));

const dir = mkdtempSync(join(tmpdir(), "muster-partial-range-"));
let db: typeof import("@/lib/db");
let FlowPage: typeof import("@/app/flow/page").default;
let PersonPage: typeof import("@/app/people/[id]/page").default;
let ana: number;

/** A Jira sync with one ticket for Ana. `historyDays` is the window the sync covered, as the real sync records it. */
function syncJira(historyDays?: number) {
  db.saveJira({
    issues: [
      {
        key: "WEB-1",
        summary: "Thing",
        type: "Story",
        status: "In Progress",
        statusCategory: "doing",
        assigneeId: "j1",
        points: 1,
        createdAt: "2026-01-02T10:00:00.000Z",
        resolvedAt: null,
        sprintId: null,
        url: "",
      },
    ],
    transitions: [],
    sprints: [],
    users: [],
    historyDays,
  });
}

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  FlowPage = (await import("@/app/flow/page")).default;
  PersonPage = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
  syncJira();
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const PARTIAL = "These figures are partial";
const flow = async (days?: string) =>
  renderToStaticMarkup(await FlowPage({ searchParams: Promise.resolve(days ? { days } : {}) }));
const person = async (days?: string) =>
  renderToStaticMarkup(
    await PersonPage({
      params: Promise.resolve({ id: String(ana) }),
      searchParams: Promise.resolve(days ? { days } : {}),
    }),
  );

describe("partial ranges: delivery times and person page", () => {
  it("says so for 60 and 90 days when Settings keeps 30", async () => {
    db.saveSettings({ historyDays: 30 });
    for (const days of ["60", "90"]) {
      expect(await flow(days)).toContain(PARTIAL);
      expect(await person(days)).toContain(PARTIAL);
    }
  });

  it("stays quiet for 30 days or no range when Settings keeps 30", async () => {
    db.saveSettings({ historyDays: 30 });
    for (const days of ["30", undefined]) {
      expect(await flow(days)).not.toContain(PARTIAL);
      expect(await person(days)).not.toContain(PARTIAL);
    }
  });

  it("stays quiet for 60 days when Settings keeps 60, and says so for 90", async () => {
    db.saveSettings({ historyDays: 60 });
    expect(await flow("60")).not.toContain(PARTIAL);
    expect(await person("60")).not.toContain(PARTIAL);
    expect(await flow("90")).toContain(PARTIAL);
    expect(await person("90")).toContain(PARTIAL);
  });

  it("says to sync again when Settings widened history after the last Jira sync", async () => {
    db.saveSettings({ historyDays: 30 });
    syncJira(30);
    db.saveSettings({ historyDays: 90 });
    for (const page of [await flow("60"), await person("60")]) {
      expect(page).toContain(PARTIAL);
      expect(page).toContain("Sync Jira again");
    }
    expect(await flow("30")).not.toContain(PARTIAL);
  });
});
