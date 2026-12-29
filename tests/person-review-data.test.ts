import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PullActivity, PullRequest } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/people/1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));
// The First review row sits inside the "All statistics" dialog, which renders nothing while closed.
vi.mock("@/components/dialog-button", () => ({ DialogButton: ({ children }: { children: ReactNode }) => children }));

const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
const dir = mkdtempSync(join(tmpdir(), "muster-person-review-data-"));
let db: typeof import("@/lib/db");
let Page: typeof import("@/app/people/[id]/page").default;
let ana: number;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  Page = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  // GitHub is connected (a repository set), so stored GitHub data shows. Tests that need it unconnected change this.
  db.saveSettings({ githubRepos: ["acme/app"], githubAuth: "cli" });
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: "ana",
    active: true,
  });
  db.saveMember({
    name: "Ben",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: "ben",
    active: true,
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, 20, 10));
  db.saveJira({
    issues: [
      {
        key: "A-1",
        summary: "Thing",
        type: "Story",
        status: "Done",
        statusCategory: "done",
        assigneeId: "j1",
        points: 1,
        createdAt: at(5),
        resolvedAt: at(14),
        sprintId: null,
        url: "",
      },
    ],
    transitions: [],
    sprints: [],
    users: [],
  });
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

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
const read = (number: number): PullActivity => ({
  pullId: `acme/app#${number}`,
  readyAt: at(12),
  requests: [],
  reviews: [],
  comments: [],
  commits: [],
});

const render = async (id: number) => {
  const page = await Page({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) });
  // React puts comment markers between adjacent text pieces, such as "None" and "reviewed".
  return renderToStaticMarkup(page).replace(/<!-- -->/g, "");
};
/** The Reviews panel of the person page, and one of its rows by label. */
const reviewsPanel = (html: string) => html.split("<section").find((x) => x.includes("Time to close")) ?? "";
const row = (panel: string, label: string) => panel.split("<li ").find((x) => x.includes(label)) ?? "";
/** The First review row of Time taken, inside All statistics. */
const firstTimeRow = (html: string) =>
  (html.split("<li ").find((x) => x.includes("First review")) ?? "").split("</li>")[0];

describe("person page: first review when pull requests are unread", () => {
  it("says there is no review data when this person's merged pull requests have no activity", async () => {
    db.saveGithub({ pulls: [pull(1, "ana"), pull(2, "ben")], users: [], activity: [read(2)] });
    const html = await render(ana);
    expect(html).toContain("No review data");
    expect(html).not.toContain("None reviewed");
  });

  it("shows only a dash for First review when this person's pull requests were read and nobody reviewed them", async () => {
    db.saveGithub({ pulls: [pull(1, "ana"), pull(2, "ben")], users: [], activity: [read(1), read(2)] });
    const html = await render(ana);
    const first = firstTimeRow(html);
    expect(first).toContain("–");
    expect(first).not.toContain("None reviewed");
    expect(html).not.toContain("No review data");
    expect(html).not.toContain("no review data for");
  });

  it("says how many merged pull requests are unread when only some were read", async () => {
    const reviewed = { ...read(1), reviews: [{ author: "ben", state: "commented" as const, at: at(13) }] };
    db.saveGithub({ pulls: [pull(1, "ana"), pull(3, "ana")], users: [], activity: [reviewed] });
    const html = await render(ana);
    expect(html).toContain(">only 1 reviewed</strong>");
    expect(html).toContain("No review data for 1 of 2");
  });

  it("shows only a dash for First review when this member has no GitHub login, even though others were reviewed", async () => {
    const cy = db.saveMember({
      name: "Cy",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    db.saveGithub({ pulls: [pull(2, "ben")], users: [], activity: [read(2)] });
    const html = await render(cy);
    const first = firstTimeRow(html);
    expect(first).toContain("–");
    expect(first).not.toContain("85% within");
    expect(first).not.toContain("Team median");
    expect(first).not.toContain("No review data");
    expect(first).not.toContain("None reviewed");
  });

  it("shows only a dash under Median pull request size when there is no GitHub data", async () => {
    const cy = db.saveMember({
      name: "Dee",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    db.saveGithub({ pulls: [pull(2, "ben")], users: [], activity: [read(2)] });
    const html = await render(cy);
    const size = html.split("Median pull request size")[1]?.split("</div>")[0] ?? "";
    expect(size).toContain("–");
    expect(size).not.toContain("Team median");
    expect(size).not.toContain("lines changed");
  });

  it("says no review data in the Reviews panel, not None closed, when all of this person's pull requests are unread", async () => {
    db.saveGithub({ pulls: [pull(1, "ana"), pull(2, "ben")], users: [], activity: [read(2)] });
    const panel = reviewsPanel(await render(ana));
    expect(row(panel, "Time to close")).toContain("No review data");
    expect(row(panel, "Time to close")).not.toContain("None closed");
    expect(row(panel, "Rounds of changes requested")).toContain("No review data");
    expect(panel).not.toContain("No pull requests closed");
  });

  it("says no review data for other people's figures when their pull requests are all unread", async () => {
    db.saveGithub({ pulls: [pull(1, "ana"), pull(2, "ben")], users: [], activity: [read(1)] });
    const panel = reviewsPanel(await render(ana));
    expect(row(panel, "Reviews given")).toContain("No review data");
    expect(row(panel, "Never answered")).toContain("No review data");
    expect(row(panel, "Time to close")).not.toContain("No review data");
  });

  it("says GitHub is not connected and shows no GitHub figures when no repository is set, even with stored data", async () => {
    db.saveSettings({ githubRepos: [] });
    try {
      db.saveGithub({ pulls: [pull(1, "ana"), pull(2, "ben")], users: [], activity: [read(1), read(2)] });
      const html = await render(ana);
      expect(html).toContain("GitHub is not connected");
      expect(html).not.toContain("Sync GitHub in Settings");
      const first = firstTimeRow(html);
      expect(first).toContain("Connect GitHub and sync in Settings");
      expect(first).not.toContain("85% within");
      const size = html.split("Median pull request size")[1]?.split("</div>")[0] ?? "";
      expect(size).toContain("–");
      expect(size).not.toContain("Team median");
      const merged = html.split("Merged pull requests")[1]?.split("</div>")[0] ?? "";
      expect(merged).toContain("–");
      expect(merged).not.toContain("Team median");
    } finally {
      db.saveSettings({ githubRepos: ["acme/app"] });
    }
  });
});

describe("person page: sync link under dashes in All statistics", () => {
  it("shows a Sync GitHub in Settings link under the dashes when there is no GitHub data, and no link on Jira rows", async () => {
    const fay = db.saveMember({
      name: "Fay",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    db.saveGithub({ pulls: [], users: [], activity: [] });
    const html = await render(fay);
    const first = firstTimeRow(html);
    expect(first).toContain("–");
    expect(first).toContain('href="/settings"');
    expect(first).toContain("Sync GitHub in Settings");
    const size = html.split("Median pull request size")[1]?.split("</div>")[0] ?? "";
    expect(size).toContain("–");
    expect(size).toContain('href="/settings"');
    expect(size).toContain("Sync GitHub in Settings");
    const merged = html.split("Merged pull requests")[1]?.split("</div>")[0] ?? "";
    expect(merged).toContain("–");
    expect(merged).toContain("Sync GitHub in Settings");
    const finished = html.split("Finished tickets")[1]?.split("</div>")[0] ?? "";
    expect(finished).not.toContain("Sync GitHub in Settings");
    const cycle = (html.split("<li ").find((x) => x.includes("Cycle time")) ?? "").split("</li>")[0];
    expect(cycle).not.toContain("Sync GitHub in Settings");
  });

  it("shows the link on First review and Median size for a linked person with no data, but not on a 0 merged count", async () => {
    db.saveGithub({ pulls: [], users: [], activity: [], historyDays: 90 });
    const html = await render(ana);
    const first = firstTimeRow(html);
    expect(first).toContain("Sync GitHub in Settings");
    const size = html.split("Median pull request size")[1]?.split("</div>")[0] ?? "";
    expect(size).toContain("Sync GitHub in Settings");
    const merged = html.split("Merged pull requests")[1]?.split("</div>")[0] ?? "";
    expect(merged).toContain(">0<");
    expect(merged).not.toContain("Sync GitHub in Settings");
  });

  it("shows no link on First review or Median size once any GitHub activity exists, even when First review is a dash", async () => {
    const ivy = db.saveMember({
      name: "Ivy",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    db.saveGithub({ pulls: [pull(2, "ben")], users: [], activity: [read(2)] });
    const html = await render(ivy);
    const first = firstTimeRow(html);
    expect(first).toContain("–");
    expect(first).not.toContain("Sync GitHub in Settings");
    const size = html.split("Median pull request size")[1]?.split("</div>")[0] ?? "";
    expect(size).not.toContain("Sync GitHub in Settings");
  });
});

describe("person page: first review count wording", () => {
  it("says reviewed, not finished, for five or more reviewed pull requests", async () => {
    const reviewed = (number: number): PullActivity => ({
      ...read(number),
      reviews: [{ author: "ben", state: "commented" as const, at: at(13) }],
    });
    const pulls = [1, 2, 3, 4, 5, 6].map((n) => pull(n, "ana"));
    db.saveGithub({ pulls, users: [], activity: pulls.map((p) => reviewed(p.number)) });
    const first = firstTimeRow(await render(ana));
    expect(first).toContain("6 reviewed");
    expect(first).not.toContain("finished");
  });
});

describe("person page: Time taken says timed for tickets with a time", () => {
  it("says only 2 timed, not finished, when 5 tickets are finished but 2 have a development start", async () => {
    db.saveJira({
      issues: Array.from({ length: 5 }, (_, i) => ({
        key: `T-${i + 1}`,
        summary: "Done ticket",
        type: "Story",
        status: "Done",
        statusCategory: "done",
        assigneeId: "j1",
        points: 1,
        createdAt: at(5),
        resolvedAt: at(14),
        sprintId: null,
        url: "",
      })),
      transitions: [0, 1].map((i) => ({
        issueKey: `T-${i + 1}`,
        at: at(8),
        from: "To Do",
        to: "In Progress",
      })),
      sprints: [],
      users: [],
    });
    // The Time taken row, not the "Cycle time, days" chart in All statistics, which also says "Cycle time".
    const timeTaken = (await render(ana)).split('<li class="grid grid-cols-[minmax(0,1fr)_auto]');
    const cycle = (timeTaken.find((x) => x.includes('font-medium">Cycle time<')) ?? "").split("</li>")[0];
    expect(cycle).toContain("only 2 timed");
    expect(cycle).not.toContain("finished");
  });
});

describe("person page: figures counted on pull requests closed before the period", () => {
  const dec = (d: number, h = 9) => new Date(2025, 11, d, h).toISOString();
  const nov = (d: number, h = 9) => new Date(2025, 10, d, h).toISOString();
  // Closed before the period (22 Dec to 20 Jan), so only its activity dated in the period is counted.
  const mergedBeforePeriod = (number: number, author: string) => ({
    ...pull(number, author),
    createdAt: dec(10),
    mergedAt: dec(15),
    closedAt: dec(15),
  });

  it("counts Ana's reviews given, response time and comments given when Ben's only unread pull request was merged in the period", async () => {
    const reviewed: PullActivity = {
      ...read(1),
      readyAt: dec(10),
      requests: [{ reviewer: "ana", at: dec(29), removedAt: null }],
      reviews: [{ author: "ana", state: "commented", at: dec(30) }],
      comments: [{ author: "ana", at: dec(30), kind: "review" }],
    };
    db.saveGithub({ pulls: [mergedBeforePeriod(1, "ben"), pull(2, "ben")], users: [], activity: [reviewed] });
    const panel = reviewsPanel(await render(ana));
    expect(row(panel, "Reviews given")).toContain(">1<");
    expect(row(panel, "Reviews given")).not.toContain("No review data");
    expect(row(panel, "Response time")).toContain("1 answered");
    expect(row(panel, "Response time")).not.toContain("No review data");
    expect(row(panel, "Comments given")).toContain(">1<");
    expect(row(panel, "Comments given")).not.toContain("No review data");
  });

  it("counts a request to Ana that was never answered, and still says no review data for the zero counts", async () => {
    const asked: PullActivity = {
      ...read(1),
      readyAt: dec(10),
      requests: [{ reviewer: "ana", at: dec(29), removedAt: null }],
    };
    db.saveGithub({ pulls: [mergedBeforePeriod(1, "ben"), pull(2, "ben")], users: [], activity: [asked] });
    const panel = reviewsPanel(await render(ana));
    expect(row(panel, "Never answered")).toContain(">1<");
    expect(row(panel, "Never answered")).not.toContain("No review data");
    expect(row(panel, "Reviews given")).toContain("No review data");
  });

  it("counts Ana's comments received when her only unread pull request was merged in the period", async () => {
    db.saveGithub({
      pulls: [mergedBeforePeriod(3, "ana"), pull(4, "ana")],
      users: [],
      activity: [{ ...read(3), readyAt: dec(10), comments: [{ author: "ben", at: dec(30), kind: "issue" }] }],
    });
    const panel = reviewsPanel(await render(ana));
    expect(row(panel, "Comments received")).toContain(">1<");
    expect(row(panel, "Comments received")).not.toContain("No review data");
  });

  it("compares Ana's reviews given with the earlier period when Ben's only unread pull request is there, and the read one closed before it", async () => {
    // Ben's #1 closed in November, before the earlier period, and Ana reviewed it in December: that review still counts.
    const reviewed: PullActivity = {
      ...read(1),
      readyAt: dec(1),
      reviews: [{ author: "ana", state: "commented", at: dec(1) }],
    };
    db.saveGithub({
      pulls: [
        { ...pull(1, "ben"), createdAt: nov(5), mergedAt: nov(10), closedAt: nov(10) },
        { ...pull(2, "ben"), createdAt: dec(5), mergedAt: dec(15), closedAt: dec(15) },
      ],
      users: [],
      activity: [reviewed],
    });
    const panel = reviewsPanel(await render(ana));
    expect(row(panel, "Reviews given")).toContain("days before: 1");
    expect(panel).not.toContain("No review data for the earlier period.");
  });
});
