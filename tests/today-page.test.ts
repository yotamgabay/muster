import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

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
afterEach(() => vi.useRealTimers());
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

it("says 0 days left for a sprint that ended yesterday, not 1 day left", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  sprintEnding(new Date(2026, 0, 6, 17));
  const html = renderToStaticMarkup(TodayPage());
  expect(html).toContain("Sprint 1");
  expect(html).toMatch(/>0<\/span><span[^>]*>days left</);
  expect(html).not.toContain(">day left<");
});

it("says 1 day left on the sprint's last day", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  sprintEnding(new Date(2026, 0, 7, 17));
  const html = renderToStaticMarkup(TodayPage());
  expect(html).toMatch(/>1<\/span><span[^>]*>day left</);
});
