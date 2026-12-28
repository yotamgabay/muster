import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PullActivity, PullRequest } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/standup/copy", () => ({ CopyButton: () => null }));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));

const dir = mkdtempSync(join(tmpdir(), "muster-empty-states-"));
let db: typeof import("@/lib/db");
let TodayPage: typeof import("@/app/page").default;
let StandupPage: typeof import("@/app/standup/page").default;
let FlowPage: typeof import("@/app/flow/page").default;
let PlannerPage: typeof import("@/app/planner/page").default;
let PresencePage: typeof import("@/app/presence/page").default;
let PersonPage: typeof import("@/app/people/[id]/page").default;
let ana: number;
let ben: number;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  TodayPage = (await import("@/app/page")).default;
  StandupPage = (await import("@/app/standup/page")).default;
  FlowPage = (await import("@/app/flow/page")).default;
  PlannerPage = (await import("@/app/planner/page")).default;
  PresencePage = (await import("@/app/presence/page")).default;
  PersonPage = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const today = () => renderToStaticMarkup(TodayPage());
const standup = () => renderToStaticMarkup(StandupPage());
const flow = async () => renderToStaticMarkup(await FlowPage({ searchParams: Promise.resolve({}) }));
const presence = async () => renderToStaticMarkup(await PresencePage({ searchParams: Promise.resolve({}) }));
const planner = async () => renderToStaticMarkup(await PlannerPage({ searchParams: Promise.resolve({}) }));
const person = async (id: number) => {
  const page = await PersonPage({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) });
  // React puts comment markers between adjacent text pieces.
  return renderToStaticMarkup(page).replace(/<!-- -->/g, "");
};

/** Ana's Jira ticket, in progress, for a sync with tickets. */
function syncWithTicket() {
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
        sprintId: null,
        url: "",
      },
    ],
    transitions: [],
    sprints: [],
    users: [],
    historyDays: 90,
  });
}

const pull = (number: number, author: string): PullRequest => ({
  id: `acme/app#${number}`,
  repo: "acme/app",
  number,
  title: `Change ${number}`,
  author,
  createdAt: at(12),
  firstReviewAt: null,
  mergedAt: at(15),
  closedAt: at(15),
  additions: 4,
  deletions: 1,
  draft: false,
  issueKey: null,
  url: "",
});

describe("empty states on Today, Standup, Delivery times and person pages", () => {
  it("Today with no active members: title and two links, no sentence", () => {
    const html = today();
    expect(html).toContain("Start with the people you lead");
    expect(html).toContain('href="/settings"');
    expect(html).toContain("Connect Jira</a>");
    expect(html).toContain('href="/team/manage"');
    expect(html).toContain("Add people by hand</a>");
    expect(html).not.toContain("to pull them in");
    expect(html).not.toContain("by hand</a>.");
  });

  it("Delivery times with no members: title and link, no sentence", async () => {
    const html = await flow();
    expect(html).toContain("No one on the team yet");
    expect(html).toContain('href="/team/manage"');
    expect(html).toContain("Add your people</a>");
    expect(html).not.toContain("</a> first");
  });

  it("Presence with no members: title and link, no sentence, and the month nav still shows", async () => {
    const html = await presence();
    expect(html).toContain("No one to mark yet");
    expect(html).toContain('href="/team/manage"');
    expect(html).toContain("Add your people</a></div>");
    expect(html).not.toContain("come back");
    expect(html).not.toContain("on the Team page");
    expect(html).toContain('aria-label="Month"');
  });

  it("Sprint with no members: title and link, no sentence", async () => {
    const html = await planner();
    expect(html).toContain("No one on the team yet");
    expect(html).toContain("Add your people</a></div>");
    expect(html).not.toContain("to plan a sprint");
  });

  describe("with one member and no Jira data", () => {
    beforeAll(() => {
      ana = db.saveMember({
        name: "Ana",
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: "j1",
        githubLogin: "ana",
        active: true,
      });
      db.saveJira({ issues: [], transitions: [], sprints: [], users: [], historyDays: 90 });
    });

    it("Today: no Jira data panel with a Settings link, no explaining sentences", () => {
      const html = today();
      expect(html).toContain("No Jira data synced yet");
      expect(html).toContain("Connect Jira in Settings</a>");
      expect(html).toContain('href="/settings"');
      expect(html).not.toContain("Presence works without it");
      expect(html).not.toContain("to see your sprint");
    });

    it("Standup: title and link, no sentence", () => {
      const html = standup();
      expect(html).toContain("No Jira data synced yet");
      expect(html).toContain("Connect Jira in Settings</a>");
      expect(html).not.toContain("to fill this in");
    });

    it("Delivery times: title and link; the tabs and the Reviews link still show, no sentence", async () => {
      const html = await flow();
      expect(html).toContain("No Jira data synced yet");
      expect(html).toContain("Connect Jira in Settings</a>");
      expect(html).not.toContain("how long work takes");
      expect(html).toContain('aria-label="Team views"');
      expect(html).toContain("Reviews →</a>");
    });

    it("person page: title and link, no sentence", async () => {
      const html = await person(ana);
      expect(html).toContain("No Jira data synced yet");
      expect(html).toContain("Connect Jira in Settings</a>");
      expect(html).not.toContain("to see their work");
    });
  });

  describe("with Jira tickets and no active members", () => {
    beforeAll(() => {
      syncWithTicket();
      db.saveMember({
        id: ana,
        name: "Ana",
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: "j1",
        githubLogin: "ana",
        active: false,
      });
    });
    afterAll(() => {
      db.saveMember({
        id: ana,
        name: "Ana",
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: "j1",
        githubLogin: "ana",
        active: true,
      });
    });

    it("Standup: title and link, no sentence", () => {
      const html = standup();
      expect(html).toContain("No one on the team yet");
      expect(html).toContain('href="/team/manage"');
      expect(html).toContain("Add your people</a>");
      expect(html).not.toContain("to see their standup");
    });

    it("Delivery times: title and link, no sentence", async () => {
      const html = await flow();
      expect(html).toContain("No one on the team yet");
      expect(html).toContain("Add your people</a>");
      expect(html).not.toContain("</a> first");
    });
  });

  describe("with Jira tickets and a second member with no work", () => {
    beforeAll(() => {
      syncWithTicket();
      ben = db.saveMember({
        name: "Ben",
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: "j2",
        githubLogin: null,
        active: true,
      });
    });

    it("Standup: a member with no work reads No tracked work, with no question", () => {
      const html = standup();
      expect(html).toContain("No tracked work");
      expect(html).not.toContain("Worth asking");
    });

    it("person page: no GitHub login linked, with a link to link one and no sentence", async () => {
      db.saveSettings({ githubRepos: ["acme/app"], githubAuth: "cli" });
      db.saveGithub({
        pulls: [pull(1, "ana")],
        users: [],
        activity: [
          {
            pullId: "acme/app#1",
            readyAt: at(12),
            requests: [],
            reviews: [{ author: "ana", state: "commented" as const, at: at(13) }],
            comments: [],
            commits: [],
          } satisfies PullActivity,
        ],
      });
      const html = await person(ben);
      expect(html).toContain("No GitHub account linked");
      expect(html).toContain('href="/team/manage"');
      expect(html).toContain("Link their GitHub login</a>");
      expect(html).not.toContain("to see their reviews");
    });

    it("person page: a ticket finished without any start still counts as finished", async () => {
      db.saveJira({
        issues: [
          {
            key: "WEB-2",
            summary: "Closed without starting",
            type: "Story",
            status: "Done",
            statusCategory: "done",
            assigneeId: "j2",
            points: null,
            estimate: 1,
            createdAt: "2026-01-02T10:00:00.000Z",
            resolvedAt: "2026-01-06T10:00:00.000Z",
            sprintId: null,
            url: "",
          },
        ],
        transitions: [],
        sprints: [],
        users: [],
        historyDays: 90,
      });
      const html = await person(ben);
      expect(html).not.toContain("No finished work yet");
      expect(html).toContain("Last 30 days · 1 finished");
    });
  });
});
