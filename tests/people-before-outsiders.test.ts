import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addDays, today } from "@/lib/dates";
import type { PullActivity, PullRequest } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/reviews",
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-people-before-"));
let db: typeof import("@/lib/db");
let ReviewsPage: typeof import("@/app/reviews/figures/page").default;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  ReviewsPage = (await import("@/app/reviews/figures/page")).default;
  db.setMode("live");
  db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: "ana",
    active: true,
  });
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** An instant at 9:00 local on the day `n` days before today. */
function ago(n: number): string {
  const [y = 0, m = 1, d = 1] = addDays(today(), -n).split("-").map(Number);
  return new Date(y, m - 1, d, 9).toISOString();
}

function pull(id: string, author: string): PullRequest {
  return {
    id,
    repo: "acme/web",
    number: Number(id.split("#")[1]),
    title: id,
    author,
    createdAt: ago(45),
    firstReviewAt: null,
    mergedAt: ago(40),
    closedAt: ago(40),
    additions: 1,
    deletions: 1,
    draft: false,
    issueKey: null,
    url: "",
  };
}

function activity(pullId: string, over: Partial<PullActivity> = {}): PullActivity {
  return { pullId, readyAt: ago(45), requests: [], reviews: [], comments: [], commits: [], ...over };
}

const page = async () => renderToStaticMarkup(await ReviewsPage({ searchParams: Promise.resolve({ period: "30" }) }));

describe("Reviews page: People hover in the earlier period", () => {
  it("shows the earlier count when a member reviewed an outsider's pull request and the team's were unread", async () => {
    db.saveSettings({ githubRepos: ["acme/web"], historyDays: 90 });
    db.saveGithub({
      pulls: [pull("acme/web#41", "ana"), pull("acme/web#42", "outsider")],
      users: [],
      activity: [activity("acme/web#42", { reviews: [{ author: "ana", state: "approved", at: ago(41) }] })],
      historyDays: 90,
    });
    const html = await page();
    expect(html).toContain('title="before 1"');
    expect(html).not.toContain("No review data for the earlier period.");
    expect(html).toContain("No review data for earlier team pull requests.");
  });

  it("shows no earlier count when nothing was counted in the earlier period and the team's were unread", async () => {
    db.saveGithub({
      pulls: [pull("acme/web#41", "ana"), pull("acme/web#42", "outsider")],
      users: [],
      activity: [activity("acme/web#42")],
      historyDays: 90,
    });
    const html = await page();
    expect(html).not.toContain('title="before');
  });
});
