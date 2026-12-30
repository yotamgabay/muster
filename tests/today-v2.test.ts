import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { quietLink } from "@/components/ui";
import { type Attention, todayText } from "@/lib/brief";
import { doingNow, newestMention, sprintPace, stageDays, type TodayMeeting, todayItems } from "@/lib/today";
import type {
  Issue,
  MeetingPoint,
  Member,
  PullActivity,
  PullRequest,
  Snapshot,
  SprintPlan,
  Transition,
} from "@/lib/types";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

const env = vi.hoisted(() => ({ lang: "en" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: env.lang }) }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/standup/copy", () => ({
  CopyButton: ({ text, quiet }: { text: string; quiet?: boolean }) =>
    createElement("pre", { "data-copy": true, "data-quiet": quiet }, text),
}));

/** January 2026: the 5th is a Monday. */
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
const day = (d: number) => `2026-01-${String(d).padStart(2, "0")}`;
const now = new Date(2026, 0, 7, 10);

const member = (id: number, name: string): Member => ({
  id,
  name,
  role: "",
  groupName: "",
  focus: 100,
  jiraAccountId: `j${id}`,
  githubLogin: `g${id}`,
  active: true,
});
const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: `Thing ${key}`,
  type: "Story",
  status: "In Progress",
  statusCategory: "doing",
  assigneeId: "j1",
  points: null,
  createdAt: at(1),
  resolvedAt: null,
  sprintId: null,
  url: "",
  ...over,
});
const base = (over: Partial<Snapshot> = {}): Snapshot => ({
  members: [member(1, "Ana Lee"), member(2, "Bo Ek"), member(3, "Cy Fox")],
  holidays: [],
  issues: [],
  transitions: [],
  pulls: [],
  sprints: [],
  presence: [],
  settings: {
    workWeek: [1, 2, 3, 4, 5],
    devStatuses: ["In Progress"],
    reviewStatuses: ["In Review"],
    doneStatuses: ["Done"],
    blockedStatuses: ["Blocked"],
    historyDays: 90,
    jiraSite: "",
    jiraEmail: "",
    jiraProjects: [],
    jiraBoardId: null,
    githubHost: "github.com",
    githubAuth: "cli",
    githubRepos: [],
    hebrewHolidays: false,
    llmUrl: "",
    summaryModel: "",
    wordsModel: "fast",
    googleClientId: "",
    llmModel: "",
    taskHow: "",
    taskTitle: "{title}",
    taskBody: "",
    taskProject: "",
    taskType: "Task",
    taskLang: "meeting",
  },
  ...over,
});
const pull = (n: number, over: Partial<PullRequest> = {}): PullRequest => ({
  id: `a/b#${n}`,
  repo: "a/b",
  number: n,
  title: `Pull ${n}`,
  author: "g1",
  createdAt: at(5),
  firstReviewAt: null,
  mergedAt: null,
  closedAt: null,
  additions: 3,
  deletions: 1,
  draft: false,
  issueKey: null,
  url: `u/pr${n}`,
  ...over,
});
const activity = (n: number, over: Partial<PullActivity> = {}): PullActivity => ({
  pullId: `a/b#${n}`,
  readyAt: null,
  requests: [],
  reviews: [],
  comments: [],
  commits: [],
  ...over,
});
const approved = { author: "g2", state: "approved" as const, at: at(6) };
const meeting = (id: number, toCheck: number, kind: TodayMeeting["kind"] = "other"): TodayMeeting => ({
  id,
  title: `Meeting ${id}`,
  kind,
  toCheck,
});
const todo = (line: number): MeetingPoint => ({
  id: line,
  meetingId: 2,
  kind: "todo",
  text: "Do it",
  voiceId: null,
  memberId: null,
  owner: "",
  line,
  auto: true,
  done: false,
});

/** A blocked ticket, a slow one, and pull requests in every state. */
function busy(): { s: Snapshot; acts: PullActivity[] } {
  const quick = ["S-1", "S-2", "S-3"];
  const s = base({
    issues: [
      ...quick.map((key) =>
        issue(key, { status: "Done", statusCategory: "done", assigneeId: "j2", resolvedAt: at(5, 17) }),
      ),
      issue("A-1", { status: "Blocked" }),
      issue("A-2"),
    ],
    transitions: [
      ...quick.flatMap((issueKey): Transition[] => [
        { issueKey, at: at(5, 9), from: "To Do", to: "In Progress" },
        { issueKey, at: at(5, 17), from: "In Progress", to: "Done" },
      ]),
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-2", at: at(1), from: "To Do", to: "In Progress" },
    ],
    pulls: [
      pull(1, { issueKey: "A-1" }),
      pull(2, { firstReviewAt: at(6) }),
      pull(3, { firstReviewAt: at(6) }),
      pull(4, { firstReviewAt: at(6) }),
      pull(5),
    ],
  });
  const acts = [
    activity(2, { commits: [{ at: at(5), checks: "failed", checkedAt: null }] }),
    activity(3, { reviews: [approved] }),
    activity(4, { reviews: [approved, { author: "g3", state: "changes", at: at(6, 10) }] }),
  ];
  return { s, acts };
}

describe("today's items", () => {
  const rows = [meeting(3, 4, "oneonone"), meeting(2, 2), meeting(1, 1)];
  const points = () => [todo(9), todo(4)];

  it("orders them, keeps one per ticket, and ends with the meeting tasks of meetings that are not 1:1s", () => {
    const { s, acts } = busy();
    const items = todayItems(s, acts, rows, points, {}, now);
    expect(items.map((i) => [i.id, i.kind])).toEqual([
      ["task:A-1", "blocked"],
      ["pull:a/b#5", "review"],
      ["pull:a/b#2", "failing"],
      ["task:A-2", "slow"],
      ["pull:a/b#3", "ready"],
      ["meeting", "meeting"],
    ]);
    expect(items.at(-1)).toMatchObject({ count: 3, meetingId: 2, title: "Meeting 2", line: 4 });
  });

  it("hides a snoozed item on that day only, without bringing back its ticket's pull request", () => {
    const { s, acts } = busy();
    const snoozed = { "task:A-1": day(7) };
    const ids = (when: Date) => todayItems(s, acts, [], points, snoozed, when).map((i) => i.id);
    expect(ids(now)).not.toContain("task:A-1");
    expect(ids(now)).not.toContain("pull:a/b#1");
    expect(ids(new Date(2026, 0, 8, 10))).toContain("task:A-1");
  });

  it("has nothing with nothing to do", () => {
    expect(todayItems(base(), [], [meeting(1, 0)], points, {}, now)).toEqual([]);
  });
});

it("counts 40 of 60 done on day 8 of 10 as 8 tickets behind", () => {
  const issues = Array.from({ length: 60 }, (_, i) =>
    issue(`A-${i}`, { sprintId: 1, ...(i < 40 ? { status: "Done", statusCategory: "done" as const } : {}) }),
  );
  const sprint = { id: 1, name: "S", state: "active" as const, startAt: at(5), endAt: at(16, 17) };
  const s = base({ issues, sprints: [sprint] });
  expect(sprintPace(s, new Date(2026, 0, 14, 10))).toMatchObject({
    total: 60,
    done: 40,
    day: 8,
    days: 10,
    behind: 8,
    ended: false,
  });
  expect(sprintPace(s, new Date(2026, 0, 19, 10))).toMatchObject({ day: 10, ended: true });
});

it("times each stage a ticket reached", () => {
  const s = base({
    issues: [issue("A-1", { status: "In Review" })],
    transitions: [
      { issueKey: "A-1", at: at(2), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(6), from: "In Progress", to: "In Review" },
    ],
  });
  const stages = stageDays(s, "A-1", now);
  expect(stages.current).toBe(2);
  expect(stages.days[1]).toBeCloseTo(2, 1);
  expect(stages.days[3]).toBeNull();
});

it("shows the stage a ticket is in now, when it moves back from review to In Progress", () => {
  const s = base({
    issues: [issue("A-1")],
    transitions: [
      { issueKey: "A-1", at: at(2), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(4), from: "In Progress", to: "In Review" },
      { issueKey: "A-1", at: at(6), from: "In Review", to: "In Progress" },
    ],
  });
  expect(stageDays(s, "A-1", now).current).toBe(1);
});

it("writes the copied text in English and in Hebrew from the same lines", () => {
  const count = { total: 3, here: 2, away: 1, unmarked: 0, title: "2 of 3 in today", holiday: null };
  const plan = { assigned: 4, unassigned: 0, likely: 6, high: 8, members: [{ basis: "own" }] } as unknown as SprintPlan;
  const work: Attention[] = [
    { kind: "blocked", title: "WEB-1 Thing", href: "", days: 2 },
    { kind: "slow", title: "WEB-2 Thing", href: "", days: 3, usual: 1.5 },
  ];
  const english = todayText("2026-01-07", count, { name: "S24", plan, left: 3, unit: "tickets" }, work);
  expect(english.split("\n").slice(2)).toEqual([
    "2 of 3 in, 1 away, 0 not marked.",
    "S24 is on track. 4 tickets left and 3 working days to go.",
    "",
    "Needs attention:",
    "- WEB-1 Thing: Blocked for 2 days.",
    "- WEB-2 Thing: Under way for 3 days. Similar work takes up to 1.5 days.",
  ]);
  const hebrew = todayText(
    "2026-01-07",
    count,
    { name: "ספרינט 24", plan, left: 3, unit: "tickets" },
    work,
    [],
    he.today.text,
    "he-IL",
    he.today.duration,
  );
  expect(hebrew.split("\n").slice(2)).toEqual([
    "2 מתוך 3 היום, 1 לא זמינים, 0 לא סומנו.",
    "ספרינט 24 בקצב. נשארו 4 טיקטים ו-3 ימי עבודה.",
    "",
    "דורש תשומת לב:",
    "- WEB-1 Thing: תקוע יומיים.",
    "- WEB-2 Thing: בעבודה 3 ימים. עבודה דומה לוקחת עד יומיים.",
  ]);
  // One of a thing takes the singular verb; more than one takes the plural.
  expect(he.today.text.left("טיקט אחד", 1)).toBe("נשאר טיקט אחד ויום עבודה אחד.");
  expect(he.today.text.left("יום מוערך אחד", 0)).toBe("נשאר יום מוערך אחד ואין ימי עבודה.");
  expect(he.today.text.left("4 טיקטים", 3)).toBe("נשארו 4 טיקטים ו-3 ימי עבודה.");
});

it("says what each person is doing", () => {
  const s = base({
    issues: [issue("A-1")],
    transitions: [{ issueKey: "A-1", at: at(5), from: "To Do", to: "In Progress" }],
    presence: [{ memberId: 2, day: day(7), status: "vacation" }],
  });
  expect(doingNow(s, now).map((p) => [p.name, p.away, p.title])).toEqual([
    ["Ana", null, "Thing A-1"],
    ["Bo", "vacation", null],
    ["Cy", null, null],
  ]);
});

it("takes the last line of the newest meeting that names the ticket, not a longer key", () => {
  const lines = [
    { meetingId: 3, n: 1, text: "A-12 is done" },
    { meetingId: 2, n: 1, text: "a-1 started" },
    { meetingId: 2, n: 5, text: "A-1 waits" },
    { meetingId: 1, n: 9, text: "A-1 planned" },
  ];
  expect(newestMention(lines, "A-1")).toMatchObject({ meetingId: 2, n: 5 });
  expect(newestMention(lines, "A-2")).toBeNull();
});

describe("the Today page", () => {
  const dir = mkdtempSync(join(tmpdir(), "muster-today-v2-"));
  let db: typeof import("@/lib/db");
  let store: typeof import("@/lib/meetings/store");
  let TodayPage: typeof import("@/app/page").default;
  let snooze: typeof import("@/app/today-actions").snooze;
  let meetingId: number;
  let line: number;

  const render = async (item?: string) =>
    renderToStaticMarkup(await TodayPage({ searchParams: Promise.resolve({ item }) })).replace(/<!-- -->/g, "");
  const titles = (html: string) => [...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map((m) => m[1]);

  beforeAll(async () => {
    process.env.MUSTER_DATA_DIR = dir;
    db = await import("@/lib/db");
    store = await import("@/lib/meetings/store");
    TodayPage = (await import("@/app/page")).default;
    snooze = (await import("@/app/today-actions")).snooze;
    db.setMode("live");
    db.saveSettings({ workWeek: [1, 2, 3, 4, 5], blockedStatuses: ["Blocked"] });
    db.saveMember({
      name: "דנה כהן",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: "j1",
      githubLogin: null,
      active: true,
    });
    db.saveJira({
      issues: [
        issue("WEB-1", { summary: "משימה אחת", status: "Blocked", sprintId: 1 }),
        issue("WEB-2", { summary: "משימה שתיים", status: "Blocked", sprintId: 1 }),
      ],
      transitions: [
        { issueKey: "WEB-1", at: at(6), from: "To Do", to: "Blocked" },
        { issueKey: "WEB-2", at: at(2), from: "To Do", to: "Blocked" },
      ],
      sprints: [{ id: 1, name: "ספרינט 24", state: "active", startAt: at(5), endAt: at(16, 17) }],
      users: [],
      historyDays: 90,
    });
    const transcript = (text: string) => ({ seconds: 60, voices: ["Speaker 1"], lines: [{ voice: 0, at: 5, text }] });
    meetingId = store.addMeeting({ title: "תכנון", day: day(6), kind: "other" }, transcript("נדבר על WEB-2 מחר"));
    line = store.listLines(meetingId)[0]!.n;
    store.addPoint(meetingId, "todo", "לבדוק", null, null, null, line);
    const private1 = store.addMeeting({ title: "אישי", day: day(7), kind: "oneonone" }, transcript("WEB-2 בסוד"));
    store.addPoint(private1, "todo", "פרטי");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });
  beforeEach(() => {
    env.lang = "en";
  });
  afterAll(() => {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });

  it("opens the first item, or the one asked for, and only one", async () => {
    const first = await render();
    expect(first).toContain("3 things need you");
    expect(titles(first)).toHaveLength(1);
    expect(titles(first)[0]).toContain("משימה שתיים");
    expect(titles(await render("task:WEB-1"))[0]).toContain("משימה אחת");
    expect(titles(await render("task:NOPE-9"))[0]).toContain("משימה שתיים");
  });

  it("shows the newest mention outside 1:1s and links the meeting row to its first unchecked task", async () => {
    const html = await render();
    expect(html).toContain("Last mentioned");
    expect(html).not.toContain("בסוד");
    expect(html).toContain("1 task from a meeting to check");
    expect(html).toContain(`href="/meetings/${meetingId}#l${line}"`);
  });

  it("keeps copy, standup and the sprint, and offers no other actions", async () => {
    const html = await render();
    expect(html).toContain("data-copy");
    expect(html).toContain('href="/standup"');
    expect(html).toContain("day 3 of 10");
    expect(html).toContain("0 of 2 tickets");
    expect(html).not.toMatch(/points|Message|Nudge|Merge/);
  });

  it("puts copy and standup as quiet links below the list, not in the header", async () => {
    const html = await render();
    const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    expect(header).not.toContain("data-copy");
    expect(header).not.toContain('href="/standup"');
    const lastRow = html.lastIndexOf('href="/?item=');
    expect(html.indexOf("data-copy")).toBeGreaterThan(lastRow);
    expect(html.indexOf('href="/standup"')).toBeGreaterThan(lastRow);
    expect(html.indexOf('href="/standup"')).toBeLessThan(html.indexOf(en.today.now));
    expect(html).toContain('data-quiet="true"');
    // React writes class before href, so the link's tag starts at the last "<a" before its href.
    const link = html.lastIndexOf("<a", html.indexOf('href="/standup"'));
    expect(html.slice(link, html.indexOf(en.today.now))).toContain(quietLink);
  });

  it("reads in Hebrew with no English words of its own", async () => {
    env.lang = "he";
    const html = await render();
    for (const words of ["3 דברים מחכים לך", "עכשיו", "זמן בכל שלב", "הוזכר לאחרונה", "להזכיר מחר", "עדיין לא"])
      expect(html).toContain(words);
    const text = html
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]*>/g, " ")
      // shown() puts a word joiner inside a ticket key in meeting text, so it stays on one line.
      .replace(/Jira|GitHub|WEB-\u2060?\d+/g, "");
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
    const { MainFrame } = await import("@/components/main-frame");
    expect(renderToStaticMarkup(createElement(MainFrame, null, "x"))).not.toContain('dir="ltr"');
  });

  it("hides a snoozed item today and shows it again tomorrow", async () => {
    await snooze("task:WEB-2");
    const today = await render();
    expect(today).toContain("2 things need you");
    expect(titles(today)[0]).toContain("משימה אחת");
    vi.setSystemTime(new Date(2026, 0, 8, 10));
    expect(await render()).toContain("3 things need you");
    vi.setSystemTime(now);
  });

  it("draws the sprint's fill and today's marker, 40 of 60 on day 8 of 10, as 67% and 80%", async () => {
    const { TodayList } = await import("@/app/today");
    const pace = {
      name: "S",
      unit: "tickets" as const,
      total: 60,
      done: 40,
      day: 8,
      days: 10,
      behind: 8,
      end: day(16),
      ended: false,
    };
    const html = renderToStaticMarkup(
      createElement(TodayList, {
        t: en.today,
        locale: "en-GB",
        presence: en.presence,
        footer: null,
        notice: null,
        pace,
        empty: null,
        rows: [],
        selected: null,
        people: [],
      }),
    );
    expect(html).toContain("width:67%");
    expect(html).toContain("inset-inline-start:80%");
    expect(html).toContain("8 tickets behind pace.");
  });

  it("links a ticket key in a detail title", async () => {
    const { TaskDetail } = await import("@/app/today");
    const item = {
      kind: "blocked" as const,
      id: "task:A-9",
      issue: issue("A-9", { summary: "Blocked by WEB-1", url: "https://jira.example/A-9" }),
      memberId: null,
      days: 2,
    };
    const html = renderToStaticMarkup(
      createElement(TaskDetail, {
        item,
        t: en.today,
        who: "No owner",
        stages: { days: [1, null, null, null], current: 0 },
        said: null,
        links: { "WEB-1": "https://jira.example/WEB-1" },
      }),
    );
    expect(html).toMatch(/<a href="https:\/\/jira\.example\/WEB-1"[^>]*>WEB-1<\/a>/);
  });

  it("shows a pull request in both languages: why, author and reviewer, checks, approvals, size and its link", async () => {
    db.saveMember({
      name: "עומר לוי",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: "omer",
      active: true,
    });
    db.saveMember({
      name: "רחל בן דוד",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: "rachel",
      active: true,
    });
    const pr = (n: number, over: Partial<PullRequest>): PullRequest => ({
      id: `acme/web#${n}`,
      repo: "acme/web",
      number: n,
      title: "Fix login",
      author: "omer",
      createdAt: at(5),
      firstReviewAt: at(6),
      mergedAt: null,
      closedAt: null,
      additions: 40,
      deletions: 10,
      draft: false,
      issueKey: null,
      url: `https://github.com/acme/web/pull/${n}`,
      ...over,
    });
    const act = (n: number, over: Partial<PullActivity>): PullActivity => ({
      pullId: `acme/web#${n}`,
      readyAt: null,
      requests: [],
      reviews: [],
      comments: [],
      commits: [],
      ...over,
    });
    // Pull requests count only while GitHub is connected, which needs a repo.
    db.saveSettings({ githubRepos: ["acme/web"] });
    db.saveGithub({
      pulls: [pr(7, {}), pr(8, { title: "Add cache", additions: 2, deletions: 2 })],
      users: [],
      activity: [
        act(7, {
          reviews: [
            { author: "rachel", state: "approved", at: at(6) },
            { author: "noa", state: "approved", at: at(6) },
          ],
          commits: [{ at: at(5), checks: "passed", checkedAt: null }],
        }),
        act(8, { commits: [{ at: at(5), checks: "failed", checkedAt: null }] }),
      ],
    });

    const ready = await render("pull:acme/web#7");
    expect(titles(ready)[0]).toContain("Fix login");
    for (const words of ["Approved and ready to merge", "Passed", "2 approved", "+40  −10", "Open in GitHub"])
      expect(ready).toContain(words);
    expect(ready).toContain("עומר לוי → רחל בן דוד");

    env.lang = "he";
    const readyHe = await render("pull:acme/web#7");
    for (const words of [
      "מאושר ומוכן למיזוג",
      "עומר לוי → רחל בן דוד",
      "עברו",
      "2 אישורים",
      "+40  −10",
      "פתיחה ב-GitHub",
    ])
      expect(readyHe).toContain(words);
    const failingHe = await render("pull:acme/web#8");
    expect(titles(failingHe)[0]).toContain("Add cache");
    for (const words of ["בדיקות נכשלות", "נכשלו", "+2  −2"]) expect(failingHe).toContain(words);

    env.lang = "en";
    const failing = await render("pull:acme/web#8");
    for (const words of ["Checks are failing", "Failed", "+2  −2"]) expect(failing).toContain(words);
  });
});
