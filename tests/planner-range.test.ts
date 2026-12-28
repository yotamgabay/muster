import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addDays, today } from "@/lib/dates";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  redirect: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/planner",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/dialog-button", () => ({ DialogButton: ({ children }: { children: ReactNode }) => children }));

const dir = mkdtempSync(join(tmpdir(), "muster-planner-range-"));
let db: typeof import("@/lib/db");
let PlannerPage: typeof import("@/app/planner/page").default;

/** An instant at local noon, `n` days before today. */
function ago(n: number): string {
  const [y = 0, m = 1, d = 1] = addDays(today(), -n).split("-").map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
}

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  PlannerPage = (await import("@/app/planner/page")).default;
  db.setMode("live");
  db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
  db.saveSettings({ estimateField: { id: "customfield_1001", name: "Estimate" } });
  db.saveJira({
    issues: [
      {
        key: "WEB-1",
        summary: "Thing",
        type: "Story",
        status: "Done",
        statusCategory: "done",
        assigneeId: "j1",
        points: null,
        createdAt: ago(5),
        resolvedAt: ago(1),
        sprintId: null,
        url: "",
        estimate: 3,
        estimateText: null,
      },
    ],
    transitions: [],
    sprints: [],
    users: [],
  });
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The planner page rendered for a Custom dates range. 28 Dec 2026 is a Monday. */
const range = async (from: string, to: string) =>
  renderToStaticMarkup(await PlannerPage({ searchParams: Promise.resolve({ from, to }) }));

describe("Sprint planner date range wording", () => {
  it("writes a one-day range as one date", async () => {
    const html = await range("2026-12-28", "2026-12-28");
    expect(html).toContain("28 Dec, 1 working day.");
    expect(html).not.toContain("28 Dec to 28 Dec");
  });

  it("keeps the from to to wording for a range of two or more days", async () => {
    const html = await range("2026-12-28", "2026-12-29");
    expect(html).toContain("28 Dec to 29 Dec, 2 working days.");
  });

  it("says day in the availability row and bar for a one-day range", async () => {
    const html = (await range("2026-12-28", "2026-12-28")).replaceAll("<!-- -->", "");
    expect(html).toContain(">1 / 1 day<");
    expect(html).toContain('aria-label="1 of 1 day"');
    expect(html).toContain('title="1 of 1 day"');
    expect(html).not.toContain("1 of 1 days");
    expect(html).not.toContain("1 / 1 days");
  });
});
