import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Issue } from "@/lib/types";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/standup/copy", () => ({ CopyButton: () => null }));

const dir = mkdtempSync(join(tmpdir(), "muster-standup-slow-"));
let db: typeof import("@/lib/db");
let StandupPage: typeof import("@/app/standup/page").default;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  StandupPage = (await import("@/app/standup/page")).default;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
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
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const standup = async () => renderToStaticMarkup(await StandupPage());
/** The markup with the popover texts removed, so only what the page shows remains. */
const withoutPopovers = (html: string) => html.replace(/<span[^>]*popover="auto"[^>]*>.*?<\/span>/g, "");

const SLOW_SENTENCE = "Longer than 85% of similar finished work took.";

function issue(key: string, over: Partial<Issue> = {}): Issue {
  return {
    key,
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
    ...over,
  };
}

describe("Standup: Slow is explained behind an info mark", () => {
  it("with no slow ticket: no Slow mark and no 85% anywhere", async () => {
    db.saveJira({
      issues: [issue("WEB-1")],
      transitions: [],
      sprints: [],
      users: [],
      historyDays: 90,
    });
    const html = await standup();
    expect(html).toContain("Doing");
    expect(html).not.toContain('aria-label="Slow"');
    expect(html).not.toContain("85%");
  });

  it("with a slow ticket: one Slow chip and info mark, and the explanation sits in a popover", async () => {
    const usual = ["S-1", "S-2", "S-3"].map((key) =>
      issue(key, { status: "Done", statusCategory: "done", resolvedAt: at(5, 17) }),
    );
    const usualMoves = ["S-1", "S-2", "S-3"].flatMap((issueKey) => [
      { issueKey, at: at(5, 9), from: "To Do", to: "In Progress" },
      { issueKey, at: at(5, 17), from: "In Progress", to: "Done" },
    ]);
    db.saveJira({
      issues: [...usual, issue("WEB-1")],
      transitions: [...usualMoves, { issueKey: "WEB-1", at: at(1), from: "To Do", to: "In Progress" }],
      sprints: [],
      users: [],
      historyDays: 90,
    });
    const html = await standup();

    // 1. The old footnote sentence is gone.
    expect(html).not.toContain("Slow: under way longer than");

    // 2. The mark is a button named Slow, and the sentence sits in a popover.
    expect(html).toContain('aria-label="Slow"');
    const popovers = html.match(/<span[^>]*popover="auto"[^>]*>.*?<\/span>/g) ?? [];
    expect(popovers.some((p) => p.includes(SLOW_SENTENCE))).toBe(true);

    // 3. Without the popover, the 85% figure appears nowhere.
    expect(withoutPopovers(html)).not.toContain("85%");
  });

  it("with many slow tickets: still exactly one Slow mark", async () => {
    const usual = ["S-1", "S-2", "S-3"].map((key) =>
      issue(key, { status: "Done", statusCategory: "done", resolvedAt: at(5, 17) }),
    );
    const usualMoves = ["S-1", "S-2", "S-3"].flatMap((issueKey) => [
      { issueKey, at: at(5, 9), from: "To Do", to: "In Progress" },
      { issueKey, at: at(5, 17), from: "In Progress", to: "Done" },
    ]);
    db.saveJira({
      issues: [...usual, issue("WEB-1"), issue("WEB-2")],
      transitions: [
        ...usualMoves,
        { issueKey: "WEB-1", at: at(1), from: "To Do", to: "In Progress" },
        { issueKey: "WEB-2", at: at(2), from: "To Do", to: "In Progress" },
      ],
      sprints: [],
      users: [],
      historyDays: 90,
    });
    const html = await standup();
    expect(html.split('aria-label="Slow"').length - 1).toBe(1);
    expect(html.split(SLOW_SENTENCE).length - 1).toBe(1);
  });
});
