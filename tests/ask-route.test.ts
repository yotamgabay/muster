import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-ask-route-"));
let db: typeof import("@/lib/db");
let route: typeof import("@/app/api/ask/route");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  route = await import("@/app/api/ask/route");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Asks for the reviews of the team and returns the GitHub part of the answer. */
function askReviews() {
  const chips = { who: "team", what: "reviews", period: "d5", filter: "all", view: "list" };
  const res = route.GET(new Request(`http://localhost/api/ask?q=${encodeURIComponent(JSON.stringify(chips))}`));
  return res.json() as Promise<{
    parts: { source: string; answer: { reviews: unknown; notes: { code: string }[] } }[];
  }>;
}
async function githubAnswer() {
  const body = await askReviews();
  const part = body.parts.find((p) => p.source === "GitHub");
  if (!part) throw new Error("no GitHub part");
  return part.answer;
}

/** Live data: one active member with a GitHub login, and one pull with a review by that member. */
function seedLiveReviews() {
  db.saveMember({
    name: "Ana Levi",
    role: "Developer",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: "ana",
    active: true,
  });
  const now = Date.now();
  db.saveGithub({
    pulls: [
      {
        id: "acme/web#1",
        repo: "acme/web",
        number: 1,
        title: "Add login page",
        author: "bob",
        createdAt: new Date(now - DAY).toISOString(),
        firstReviewAt: null,
        mergedAt: null,
        closedAt: null,
        additions: 10,
        deletions: 2,
        draft: false,
        issueKey: null,
        url: "https://github.com/acme/web/pull/1",
      },
    ],
    users: [],
    activity: [
      {
        pullId: "acme/web#1",
        readyAt: null,
        requests: [],
        reviews: [{ author: "ana", state: "approved", at: new Date(now - HOUR).toISOString() }],
        comments: [],
        commits: [],
      },
    ],
  });
}

describe("GET /api/ask uses stored GitHub activity only while GitHub is connected", () => {
  beforeEach(() => {
    db.setMode("live");
    db.db("live").exec("DELETE FROM setting; DELETE FROM member; DELETE FROM pull; DELETE FROM pull_activity;");
  });

  it("leaves stored activity out while GitHub is not connected", async () => {
    seedLiveReviews();
    const answer = await githubAnswer();
    expect(answer.reviews).toBeNull();
    expect(answer.notes.map((n) => n.code)).toContain("notConnected");
    expect(answer.notes.map((n) => n.code)).not.toContain("noData");
  });

  it("says no data, not not connected, when GitHub is connected but has no activity", async () => {
    db.saveSettings({ githubHost: "github.com", githubAuth: "cli", githubRepos: ["acme/web"] });
    const answer = await githubAnswer();
    expect(answer.notes.map((n) => n.code)).toContain("noData");
    expect(answer.notes.map((n) => n.code)).not.toContain("notConnected");
  });

  it("uses stored activity once GitHub is connected", async () => {
    seedLiveReviews();
    db.saveSettings({ githubHost: "github.com", githubAuth: "cli", githubRepos: ["acme/web"] });
    const answer = await githubAnswer();
    expect(answer.reviews).not.toBeNull();
    expect(answer.notes.map((n) => n.code)).not.toContain("noData");
  });

  it("shows the sample team's reviews in sample data, with nothing connected", async () => {
    db.setMode("demo");
    const answer = await githubAnswer();
    db.setMode("live");
    expect(answer.reviews).not.toBeNull();
    expect(answer.notes.map((n) => n.code)).not.toContain("notConnected");
  });
});
