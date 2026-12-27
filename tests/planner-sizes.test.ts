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

const dir = mkdtempSync(join(tmpdir(), "muster-planner-sizes-"));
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
  // Done without ever being started: no transitions, so no cycle time.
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

const page = async () => renderToStaticMarkup(await PlannerPage({ searchParams: Promise.resolve({}) }));
/** The list item of one estimate size, by its number of days. */
const row = (html: string, points: number) =>
  html
    .split("</li>")
    .map((x) => x.slice(x.lastIndexOf("<li class=")))
    .find((x) => x.includes(`>${points}<span`)) ?? "";

describe("Sprint size rows with no cycle time", () => {
  it("says only No data for an estimate whose finished tickets have no cycle time", async () => {
    const r = row(await page(), 3);
    expect(r).toContain("No data");
    expect(r).not.toContain("on little evidence");
    expect(r).not.toContain("Median");
    expect(r).not.toContain("–");
    expect(r).not.toContain("none finished");
  });
});
