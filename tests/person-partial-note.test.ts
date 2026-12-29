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
// The "All statistics" dialog renders nothing while closed, so the mock lets its content render.
vi.mock("@/components/dialog-button", () => ({ DialogButton: ({ children }: { children: ReactNode }) => children }));

const dir = mkdtempSync(join(tmpdir(), "muster-person-partial-note-"));
let db: typeof import("@/lib/db");
let Page: typeof import("@/app/people/[id]/page").default;
let ana: number;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  Page = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ana = db.saveMember({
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

const person = async (id: number, days: string) => {
  const page = await Page({
    params: Promise.resolve({ id: String(id) }),
    searchParams: Promise.resolve({ days }),
  });
  // React puts comment markers between adjacent text pieces.
  return renderToStaticMarkup(page).replace(/<!-- -->/g, "");
};

describe("All statistics partial data note", () => {
  it("shows the Partial data note in the dialog when Settings keeps less history", async () => {
    db.saveSettings({ historyDays: 30, jiraSyncedDays: 90 });
    const html = await person(ana, "90");
    // One chip in the dialog and one on the page.
    expect(html.split('aria-label="Partial data"').length - 1).toBe(2);
    // The sentence sits only inside popover spans, never in a paragraph.
    expect(html.split("These figures are partial").length - 1).toBe(2);
    expect(html.match(/<span[^>]*popover="auto"[^>]*>These figures are partial[^<]*<\/span>/g)).toHaveLength(2);
    expect(html).toContain("Settings keeps only 30 days");
  });

  it("shows the Partial data note in the dialog when the last Jira sync covered less", async () => {
    db.saveSettings({ historyDays: 90, jiraSyncedDays: 30 });
    const html = await person(ana, "90");
    expect(html.split('aria-label="Partial data"').length - 1).toBe(2);
    expect(html.split("These figures are partial").length - 1).toBe(2);
    expect(html.match(/<span[^>]*popover="auto"[^>]*>These figures are partial[^<]*<\/span>/g)).toHaveLength(2);
    expect(html).toContain("the last Jira sync covered only 30 days");
  });

  it("shows no partial data note when the range fits the history", async () => {
    db.saveSettings({ historyDays: 90, jiraSyncedDays: 90 });
    const html = await person(ana, "90");
    expect(html).not.toContain("Partial data");
    expect(html).not.toContain("These figures are partial");
  });
});
