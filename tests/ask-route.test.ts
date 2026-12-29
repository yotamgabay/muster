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

/** Asks for the chips and returns the answer's parts, with the fields these tests read. */
function askChips(what: string) {
  const chips = { who: "team", what, period: "d5", filter: "all", view: "list" };
  const res = route.GET(new Request(`http://localhost/api/ask?q=${encodeURIComponent(JSON.stringify(chips))}`));
  return res.json() as Promise<{
    parts: { source: string; answer: { items: { key?: string; pull?: unknown }[]; notes: { code: string }[] } }[];
  }>;
}

/** Live data: one active member with a GitHub login, an open pull by that member, and the Jira ticket it names. */
function seedLivePull() {
  db.saveMember({
    name: "Ana Levi",
    role: "Developer",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: "ana",
    active: true,
  });
  const now = Date.now();
  db.saveGithub({
    pulls: [
      {
        id: "acme/web#2",
        repo: "acme/web",
        number: 2,
        title: "WEB-1 Add login form",
        author: "ana",
        createdAt: new Date(now - DAY).toISOString(),
        firstReviewAt: null,
        mergedAt: null,
        closedAt: null,
        additions: 10,
        deletions: 2,
        draft: false,
        issueKey: "WEB-1",
        url: "https://github.com/acme/web/pull/2",
      },
    ],
    users: [],
    activity: [],
  });
  db.saveJira({
    issues: [
      {
        key: "WEB-1",
        summary: "Login form",
        type: "Story",
        status: "In Progress",
        statusCategory: "doing",
        assigneeId: "j1",
        points: 1,
        createdAt: new Date(now - 2 * DAY).toISOString(),
        resolvedAt: null,
        sprintId: null,
        url: "",
      },
    ],
    transitions: [],
    sprints: [],
    users: [],
  });
}

describe("GET /api/ask uses stored GitHub activity only while GitHub is connected", () => {
  beforeEach(() => {
    db.setMode("live");
    db.db("live").exec(
      "DELETE FROM setting; DELETE FROM member; DELETE FROM pull; DELETE FROM pull_activity; DELETE FROM issue;",
    );
  });

  it("lists no stored pull requests while GitHub is not connected", async () => {
    seedLivePull();
    for (const what of ["pulls", "work"]) {
      const part = (await askChips(what)).parts.find((p) => p.source === "GitHub");
      expect(part?.answer.items).toEqual([]);
      expect(part?.answer.notes.map((n) => n.code)).toContain("notConnected");
    }
  });

  it("leaves the pull request link off tickets while GitHub is not connected", async () => {
    seedLivePull();
    const ticket = (await askChips("work")).parts
      .find((p) => p.source === "Jira")
      ?.answer.items.find((i) => i.key === "WEB-1");
    expect(ticket).toBeDefined();
    expect(ticket?.pull).toBeUndefined();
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

describe("GET /api/ask leaves 1:1s out of meetings and tasks", () => {
  let store: typeof import("@/lib/meetings/store");
  let dates: typeof import("@/lib/dates");
  beforeAll(async () => {
    store = await import("@/lib/meetings/store");
    dates = await import("@/lib/dates");
  });
  beforeEach(() => {
    db.setMode("live");
    db.db("live").exec(
      "DELETE FROM meeting_point; DELETE FROM voice; DELETE FROM meeting; DELETE FROM setting; DELETE FROM member;",
    );
  });

  /** Asks for the chips and returns the whole answer as text, so any row that shows can be looked for. */
  async function askText(what: string, who: "team" | number[]) {
    const chips = { who, what, period: "d5", filter: "all", view: "list" };
    const res = route.GET(new Request(`http://localhost/api/ask?q=${encodeURIComponent(JSON.stringify(chips))}`));
    return JSON.stringify(await res.json());
  }

  it("shows a team meeting's to-do and none of a 1:1's, for the team and for the person", async () => {
    const anaId = db.saveMember({
      name: "Ana Levi",
      role: "Developer",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const ana = db.listMembers().find((m) => m.id === anaId);
    if (!ana) throw new Error("no such member");
    const day = dates.today();
    const transcript = { voices: ["S1"], lines: [{ voice: 0, at: 0, text: "Hello." }], seconds: 10 };
    const retro = store.addMeeting({ title: "Retro rq1", day, kind: "retro" }, transcript);
    store.addPoint(retro, "todo", "Retro task rq2", null, ana);
    const oneOnOne = store.addMeeting(
      { title: "1:1 with Ana rq3", day, kind: "oneonone", withId: anaId, withName: "Ana Levi" },
      transcript,
    );
    store.addPoint(oneOnOne, "todo", "Private task rq4", null, ana);

    for (const who of ["team", [anaId]] as ("team" | number[])[]) {
      for (const what of ["meetings", "tasks"]) {
        const text = await askText(what, who);
        expect(text).toContain("Retro task rq2");
        expect(text).not.toContain("rq3");
        expect(text).not.toContain("rq4");
      }
    }
  });
});
