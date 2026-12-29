import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Issue, Sprint } from "@/lib/types";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en", path: "/team" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  redirect: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => env.path,
  useSearchParams: () => new URLSearchParams(),
}));
// Only the button's label: the dialog's own words are not part of this screen.
vi.mock("@/components/dialog-button", async () => {
  const { createElement } = await import("react");
  return { DialogButton: ({ label }: { label: string }) => createElement("button", null, label) };
});

const dir = mkdtempSync(join(tmpdir(), "muster-team-v2-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let TeamPage: typeof import("@/app/team/page").default;
let FlowPage: typeof import("@/app/flow/page").default;
let ana: number;
let ben: number;
let cara: number;

/** Wednesday 7 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 7, 10);

const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: `Work ${key}`,
  type: "Story",
  status: "To Do",
  statusCategory: "todo",
  assigneeId: "j1",
  points: 8,
  createdAt: "2026-01-02T10:00:00.000Z",
  resolvedAt: null,
  sprintId: 1,
  url: "",
  ...over,
});
const sprint: Sprint = {
  id: 1,
  name: "S1",
  state: "active",
  startAt: "2026-01-05T09:00:00.000Z",
  endAt: "2026-01-16T17:00:00.000Z",
};
const tickets = [
  issue("WEB-1", { status: "Done", statusCategory: "done", resolvedAt: "2026-01-06T10:00:00.000Z" }),
  issue("WEB-2", { status: "In Progress", statusCategory: "doing" }),
  issue("WEB-3"),
  issue("WEB-4", { status: "Blocked", statusCategory: "doing" }),
  issue("WEB-5", { sprintId: null }),
];
const sync = (issues = tickets, sprints = [sprint]) =>
  db.saveJira({ issues, transitions: [], sprints, users: [], historyDays: 90 });

const render = async (person?: number | string) =>
  renderToStaticMarkup(
    await TeamPage({ searchParams: Promise.resolve({ person: person === undefined ? undefined : String(person) }) }),
  ).replace(/<!-- -->/g, "");
const name = (html: string) => /<h1[^>]*><span dir="auto">(.*?)<\/span>/.exec(html)?.[1];

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  TeamPage = (await import("@/app/team/page")).default;
  FlowPage = (await import("@/app/flow/page")).default;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const member = (name: string, jiraAccountId: string | null) =>
    db.saveMember({ name, role: "Dev", groupName: "", focus: 100, jiraAccountId, githubLogin: null, active: true });
  ana = member("Ana", "j1");
  ben = member("Ben", "j2");
  cara = member("Cara", null);
  sync();
});
beforeEach(() => {
  env.lang = "en";
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe("the Team screen", () => {
  it("lists every active member once and opens the first, or the one asked for", async () => {
    const html = await render();
    for (const id of [ana, ben, cara]) expect(html.split(`href="/team?person=${id}"`)).toHaveLength(2);
    expect(name(html)).toBe("Ana");
    expect(name(await render(ben))).toBe("Ben");
    expect(name(await render("999"))).toBe("Ana");
  });

  it("counts the running sprint's tickets, never points", async () => {
    const html = await render();
    expect(html).toContain("3 tickets left");
    expect(html).toContain("1 ticket done, 2 in progress, 1 not started");
    expect(html).not.toMatch(/\bpoints?\b|\bpts\b/i);
  });

  it("lists open tickets with their state", async () => {
    const html = await render();
    expect(html).not.toContain("WEB-1<");
    for (const key of ["WEB-2", "WEB-3", "WEB-4"]) expect(html).toContain(`>${key}</bdi>`);
    expect(html).not.toContain("WEB-5");
    expect(html).toContain("Blocked");
    expect(html.indexOf("WEB-2")).toBeLessThan(html.indexOf("WEB-4"));
    expect(html.indexOf("WEB-4")).toBeLessThan(html.indexOf("WEB-3"));
  });

  it("shows a checked meeting task to its owner only", async () => {
    const lines = { seconds: 10, voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }] };
    const meeting = store.addMeeting({ title: "Weekly", day: "2026-01-06", kind: "other" }, lines);
    const owner = db.listMembers().find((m) => m.id === ana)!;
    const task = (text: string) => store.addPoint(meeting, "todo", text, null, owner);
    store.setPointState(task("Send the plan"), "checked");
    task("Not checked yet");
    store.setPointState(task("Dropped one"), "dismissed");
    const done = task("Already done");
    store.setPointState(done, "checked");
    store.setPointDone(done, true);
    const html = await render(ana);
    expect(html).toContain("Send the plan");
    expect(html).toContain("Weekly");
    for (const text of ["Not checked yet", "Dropped one", "Already done"]) expect(html).not.toContain(text);
    expect(await render(ben)).not.toContain("Send the plan");
  });

  it("says Jira is not linked for a person with no account", async () => {
    const html = await render(cara);
    expect(html).toContain("Jira not linked");
    expect(html).toContain("No open tasks");
  });

  it("links to the other views and the person's page; delivery times shows the trends", async () => {
    const html = await render();
    for (const href of ["/flow", "/presence", `/people/${ana}`]) expect(html).toContain(`href="${href}"`);
    expect(html).toContain("Manage team");
    const flow = renderToStaticMarkup(await FlowPage({ searchParams: Promise.resolve({}) }));
    expect(flow).toContain('aria-label="How the team is doing"');
  });

  it("is in Hebrew, right to left, with the Hebrew cookie", async () => {
    env.lang = "he";
    const html = await render();
    for (const words of ["הספרינט הנוכחי", "משימות פתוחות", "ניהול הצוות", "לעמוד האישי", "חסום", "נותרו 3"])
      expect(html).toContain(words);
    const text = html.replace(/<[^>]*>/g, " ").replace(/Jira|WEB-\d+|Work|Ana|Ben|Cara|Dev|Weekly|Send the plan/g, "");
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
    const { MainFrame } = await import("@/components/main-frame");
    const frame = () => renderToStaticMarkup(createElement(MainFrame, null, "x"));
    expect(frame()).not.toContain('dir="ltr"');
    env.path = "/team/manage";
    expect(frame()).toContain('dir="ltr"');
    env.path = "/team";
  });

  it("counts estimated days when the team estimates in days", async () => {
    db.saveSettings({ estimateField: { id: "f1", name: "Estimate" } });
    sync(tickets.map((i) => ({ ...i, estimate: 2 })));
    const html = await render();
    expect(html).toContain("6 estimated days left");
    expect(html).toContain("2 estimated days done, 4 in progress, 2 not started");
    db.saveSettings({ estimateField: null });
  });

  it("says when no sprint is running, and when there are no tickets", async () => {
    sync(tickets, []);
    const none = await render();
    expect(none).toContain("No sprint is running");
    expect(none).not.toContain("tickets left");
    sync([], []);
    expect(await render()).toContain("Connect Jira in Settings");
  });
});

describe("a meeting task sent to Jira", () => {
  /** A checked task owned by `who`, optionally already sent as `key`. */
  const task = (text: string, who: number, key: string | null) => {
    const meeting = store.addMeeting(
      { title: "Sent", day: "2026-01-06", kind: "other" },
      { seconds: 10, voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text }] },
    );
    const owner = db.listMembers().find((m) => m.id === who)!;
    const pointId = store.addPoint(meeting, "todo", text, null, owner);
    store.setPointState(pointId, "checked");
    if (key) {
      const mode = db.getMode();
      const mark = { pointId, label: "", project: "WEB", summary: text, attemptedAt: "2026-01-07T10:00:00.000Z" };
      expect(store.reserveTask(mode, mark)).toBe(true);
      store.saveTaskKey(mode, pointId, key, `https://jira.example/browse/${key}`);
    }
    return text;
  };

  beforeEach(() => sync());

  it("shows a task whose backlog ticket is not listed as In Jira, once", async () => {
    const text = task("Backlog task", cara, "WEB-5");
    const html = await render(cara);
    expect(html.split(text)).toHaveLength(2);
    expect(html.split("In Jira")).toHaveLength(2);
  });

  it("shows only the ticket row when the sent ticket is already listed", async () => {
    const text = task("Listed task", ana, "WEB-2");
    const html = await render(ana);
    expect(html.split(text)).toHaveLength(1);
    expect(html.split(">WEB-2</bdi>")).toHaveLength(2);
  });

  it("shows neither row when the sent ticket is Done in Jira", async () => {
    const text = task("Finished task", cara, "WEB-1");
    const html = await render(cara);
    expect(html.split(text)).toHaveLength(1);
    expect(html).not.toContain("WEB-1");
  });

  it("says 1 not started in Hebrew, and more than one as before", () => {
    expect(he.team.loadText(1, 2, 1, "tickets")).toBe("טיקט אחד הושלם, 2 בעבודה, 1 טרם התחיל");
    expect(he.team.loadText(1, 2, 2, "tickets")).toBe("טיקט אחד הושלם, 2 בעבודה, 2 טרם התחילו");
  });
});
