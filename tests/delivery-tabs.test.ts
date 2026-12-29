import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  redirect: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/team",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/team/actions", () => ({
  addFromJira: vi.fn(),
  linkAccount: vi.fn(),
  removeMember: vi.fn(),
  setActive: vi.fn(),
  submitMember: vi.fn(),
}));

vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));

const dir = mkdtempSync(join(tmpdir(), "muster-delivery-tabs-"));
let db: typeof import("@/lib/db");
let TeamPage: typeof import("@/app/team/page").default;
let FlowPage: typeof import("@/app/flow/page").default;
let PersonPage: typeof import("@/app/people/[id]/page").default;
let PresencePage: typeof import("@/app/presence/page").default;
let ana: number;

/** A Jira sync with one ticket for Ana, or with no tickets at all. */
function syncJira(withTickets = true) {
  db.saveJira({
    issues: withTickets
      ? [
          {
            key: "WEB-1",
            summary: "Thing",
            type: "Story",
            status: "In Progress",
            statusCategory: "doing",
            assigneeId: "j1",
            points: 1,
            createdAt: "2026-01-02T10:00:00.000Z",
            resolvedAt: null,
            sprintId: null,
            url: "",
          },
        ]
      : [],
    transitions: [],
    sprints: [],
    users: [],
  });
}

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  TeamPage = (await import("@/app/team/page")).default;
  FlowPage = (await import("@/app/flow/page")).default;
  PersonPage = (await import("@/app/people/[id]/page")).default;
  PresencePage = (await import("@/app/presence/page")).default;
  db.setMode("live");
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "j1",
    githubLogin: null,
    active: true,
  });
  syncJira();
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const team = async () => renderToStaticMarkup(await TeamPage({}));
const flow = async () => renderToStaticMarkup(await FlowPage({ searchParams: Promise.resolve({}) }));

/** The whole <a> element whose visible text is `label`. */
const linkTo = (html: string, label: string) => html.match(new RegExp(`<a [^>]*>${label}</a>`))?.[0] ?? "";

describe("Delivery times is a visible tab beside the team list", () => {
  it("links from /team to delivery times and presence, without tabs", async () => {
    const html = await team();
    expect(html).not.toContain('aria-label="Team views"');
    expect(linkTo(html, "Delivery times")).toContain('href="/flow"');
    expect(linkTo(html, "Presence")).toContain('href="/presence"');
  });

  it("shows Presence as a third tab on /flow and /presence, and Presence is current on its own page", async () => {
    expect(linkTo(await flow(), "Presence")).toContain('href="/presence"');
    const presence = renderToStaticMarkup(await PresencePage({ searchParams: Promise.resolve({}) }));
    expect(linkTo(presence, "Presence")).toContain('aria-current="page"');
    expect(linkTo(presence, "Team list")).toContain('href="/team"');
    expect(linkTo(presence, "Delivery times")).toContain('href="/flow"');
  });

  it("drops the old subtitle text and its link from /team", async () => {
    const html = await team();
    expect(html).not.toContain("Pick a person");
    expect(html).not.toContain("delivery times for everyone");
  });

  it("shows the same nav on /flow with Delivery times current and the heading Delivery times, with data", async () => {
    const html = await flow();
    expect(html).toContain('aria-label="Team views"');
    expect(html).toMatch(/<h1[^>]*>Delivery times/);
    expect(html).not.toContain("<bdi>Team</bdi>");
    expect(linkTo(html, "Delivery times")).toContain('aria-current="page"');
    expect(linkTo(html, "Team list")).not.toContain("aria-current");
    expect(linkTo(html, "Team list")).toContain('href="/team"');
    expect(html).toContain("Dev and review time by person");
  });

  it("shows the tabs on /flow when no Jira data is synced yet", async () => {
    syncJira(false);
    const html = await flow();
    expect(html).toContain("No Jira data synced yet");
    expect(linkTo(html, "Delivery times")).toContain('aria-current="page"');
    expect(linkTo(html, "Team list")).toContain('href="/team"');
    syncJira();
  });

  it("shows the tabs on /flow when no one is on the team", async () => {
    db.saveMember({
      id: ana,
      name: "Ana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: "j1",
      githubLogin: null,
      active: false,
    });
    const html = await flow();
    expect(html).toContain("No one on the team yet");
    expect(linkTo(html, "Delivery times")).toContain('aria-current="page"');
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
  });
});

describe("Timed tickets are counted as timed", () => {
  it("says timed, not finished, for the tickets that have a time", async () => {
    db.saveJira({
      issues: Array.from({ length: 5 }, (_, i) => ({
        key: `WEB-${20 + i}`,
        summary: "Done ticket",
        type: "Story",
        status: "Done",
        statusCategory: "done",
        assigneeId: "j1",
        points: 1,
        createdAt: "2026-01-02T10:00:00.000Z",
        resolvedAt: new Date().toISOString(),
        sprintId: null,
        url: "",
      })),
      transitions: [0, 1].map((i) => ({
        issueKey: `WEB-${20 + i}`,
        at: "2026-01-05T10:00:00.000Z",
        from: "To Do",
        to: "In Progress",
      })),
      sprints: [],
      users: [],
    });
    const page = await flow();
    expect(page).toMatch(/85% ≤ [^<]+ · 2 timed/);
    expect(page).not.toMatch(/85% ≤ [^<]+ · 2 finished/);
    const person = renderToStaticMarkup(
      await PersonPage({ params: Promise.resolve({ id: String(ana) }), searchParams: Promise.resolve({}) }),
    );
    expect(person).toContain("Last 30 days · 2 timed");
    syncJira();
  });
});

describe("Epics empty state says only what the sync read", () => {
  it("says no open or recently updated epics when the sync stored none", async () => {
    db.saveJira({
      issues: [
        {
          key: "WEB-1",
          summary: "Thing",
          type: "Story",
          status: "In Progress",
          statusCategory: "doing",
          assigneeId: "j1",
          points: 1,
          createdAt: "2026-01-02T10:00:00.000Z",
          resolvedAt: null,
          sprintId: null,
          url: "",
        },
      ],
      transitions: [],
      sprints: [],
      users: [],
      epics: [],
      epicTickets: [],
    });
    const html = await flow();
    expect(html).toContain("No open or recently updated epics");
    expect(html).not.toContain("No epics in Jira");
    syncJira();
  });
});
