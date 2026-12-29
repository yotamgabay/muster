import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Issue } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/people/1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));

const dir = mkdtempSync(join(tmpdir(), "muster-person-today-"));
let db: typeof import("@/lib/db");
let Page: typeof import("@/app/people/[id]/page").default;
let ana: number;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  Page = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const render = async () =>
  renderToStaticMarkup(await Page({ params: Promise.resolve({ id: String(ana) }), searchParams: Promise.resolve({}) }));

describe("person page: Today line", () => {
  it("leaves out Today and Not marked on an unmarked Saturday", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 10, 10));
    const html = await render();
    expect(html).not.toContain("Today:");
    // The Presence bar below the header counts "Not marked" days in the range, so only the header's Today line is checked.
    expect(html.split("</header>")[0]).not.toContain("Not marked");
  });

  it("shows Today and Not marked on an unmarked working day", async () => {
    vi.setSystemTime(new Date(2026, 0, 8, 10));
    const html = await render();
    expect(html).toContain("Today:");
    expect(html).toContain("Not marked");
  });

  it("leaves out Today on a weekday that is a team holiday", async () => {
    db.setHoliday("2026-01-07", "Company day");
    vi.setSystemTime(new Date(2026, 0, 7, 10));
    const html = await render();
    expect(html).not.toContain("Today:");
    db.setHoliday("2026-01-07", null);
  });

  it("shows Today and Office on a Saturday with a mark", async () => {
    db.setPresence([{ memberId: ana, day: "2026-01-10" }], "office");
    vi.setSystemTime(new Date(2026, 0, 10, 10));
    const html = await render();
    expect(html).toContain("Today:");
    expect(html).toContain("Office");
    vi.useRealTimers();
  });
});

describe("person page: blocked time", () => {
  const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
  const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
    key,
    summary: "Thing",
    type: "Story",
    status: "In Progress",
    statusCategory: "doing",
    assigneeId: "j1",
    points: 1,
    createdAt: at(1),
    resolvedAt: null,
    sprintId: null,
    url: "",
    ...over,
  });

  it("shows blocked working days, and no days so far, on a blocked ticket", async () => {
    db.saveMember({
      id: ana,
      name: "Ana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: "j1",
      githubLogin: null,
      active: true,
    });
    db.saveJira({
      issues: [issue("A-1", { status: "Blocked" }), issue("A-2")],
      transitions: [{ issueKey: "A-1", at: at(6), from: "In Progress", to: "Blocked" }],
      sprints: [],
      users: [],
    });
    db.setPresence([{ memberId: ana, day: "2026-01-07" }], "vacation");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 8, 10));
    const html = await render();
    expect(html).toContain("Blocked for 2 days");
    expect(html.split("so far").length - 1).toBe(1);
    vi.useRealTimers();
  });
});
