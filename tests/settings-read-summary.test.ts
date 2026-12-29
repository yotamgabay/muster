import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Issue } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/settings",
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-settings-read-"));
let db: typeof import("@/lib/db");
let SettingsPage: typeof import("@/app/settings/page").default;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  SettingsPage = (await import("@/app/settings/page")).default;
  db.setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const settingsPage = async () => renderToStaticMarkup(await SettingsPage()).replace(/<!-- -->/g, "");

const ticket = (key: string): Issue => ({
  key,
  summary: "Thing",
  type: "Story",
  status: "In Progress",
  statusCategory: "doing",
  assigneeId: "j1",
  points: null,
  estimate: 2,
  createdAt: "2026-01-02T10:00:00.000Z",
  resolvedAt: null,
  sprintId: null,
  url: "",
});

/** A Jira sync whose estimates were read from the picked field. */
function syncWithEstimates(issues: Issue[]) {
  db.saveSettings({ estimateField: { id: "customfield_10016", name: "Story point estimate" } });
  db.saveJira({
    issues,
    transitions: [],
    sprints: [],
    users: [],
    historyDays: 90,
    fields: [{ id: "customfield_10016", name: "Story point estimate" }],
    estimateReadId: "customfield_10016",
  });
}

describe("Settings: the estimate read summary", () => {
  it("one ticket read says ticket, not tickets", async () => {
    syncWithEstimates([ticket("WEB-1")]);
    const html = await settingsPage();
    expect(html).toContain("Read 1 of 1 ticket</p>");
    expect(html).not.toContain("Read 1 of 1 tickets");
  });

  it("two tickets read keeps tickets", async () => {
    syncWithEstimates([ticket("WEB-1"), ticket("WEB-2")]);
    const html = await settingsPage();
    expect(html).toContain("Read 2 of 2 tickets</p>");
  });
});
