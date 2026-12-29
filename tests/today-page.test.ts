import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/standup/copy", () => ({ CopyButton: () => null }));

const dir = mkdtempSync(join(tmpdir(), "muster-today-page-"));
let db: typeof import("@/lib/db");
let TodayPage: typeof import("@/app/page").default;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  TodayPage = (await import("@/app/page")).default;
  db.setMode("live");
  db.saveSettings({ workWeek: [1, 2, 3, 4, 5] });
  db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

/** A Jira sync with Ana's one ticket in a sprint that ends at `end`. */
function sprintEnding(end: Date) {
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
        sprintId: 1,
        url: "",
      },
    ],
    transitions: [],
    sprints: [
      {
        id: 1,
        name: "Sprint 1",
        state: "active",
        startAt: new Date(2026, 0, 1).toISOString(),
        endAt: end.toISOString(),
      },
    ],
    users: [],
    historyDays: 90,
  });
}

const render = async () => renderToStaticMarkup(await TodayPage({})).replace(/<!-- -->/g, "");

it("says a sprint that ended yesterday has ended", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  sprintEnding(new Date(2026, 0, 6, 17));
  const html = await render();
  expect(html).toContain("Sprint 1");
  expect(html).toContain("Ended 6 Jan");
});

it("names the weekday a running sprint ends", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  sprintEnding(new Date(2026, 0, 9, 17));
  const html = await render();
  expect(html).toContain("Ends Friday.");
  expect(html).toContain("Nothing needs you");
});
