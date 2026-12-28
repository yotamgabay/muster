import { expect, it } from "vitest";
import {
  headcount,
  isCount,
  needsYou,
  sprintWords,
  standup,
  standupNote,
  standupText,
  talkingPoints,
  teamGroups,
  thinDays,
  todayPeople,
  todayText,
  workItems,
} from "@/lib/brief";
import { formatDay } from "@/lib/dates";
import { memberStats } from "@/lib/metrics";
import type { Issue, Member, PullRequest, Snapshot, SprintPlan, Transition } from "@/lib/types";

/** January 2026: the 5th is a Monday. */
const at = (d: number, h = 9) => new Date(2026, 0, d, h).toISOString();
const day = (d: number) => `2026-01-${String(d).padStart(2, "0")}`;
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
const pull = (n: number, over: Partial<PullRequest> = {}): PullRequest => ({
  id: `a/b#${n}`,
  repo: "a/b",
  number: n,
  title: `PR ${n}`,
  author: "G1",
  createdAt: at(5),
  firstReviewAt: null,
  mergedAt: null,
  closedAt: null,
  additions: 1,
  deletions: 1,
  draft: false,
  issueKey: null,
  url: "u",
  ...over,
});
const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: "Thing",
  type: "Story",
  status: "In Progress",
  statusCategory: "doing",
  assigneeId: "j1",
  points: 1,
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
  presence: [1, 2, 3].map((id) => ({ memberId: id, day: day(7), status: "office" as const })),
  settings: {
    workWeek: [1, 2, 3, 4, 5],
    devStatuses: ["In Progress"],
    reviewStatuses: [],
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
const now = new Date(2026, 0, 7, 10);

it("asks for nothing when all is well", () => expect(needsYou(base(), null, now)).toEqual([]));

it("flags unreviewed pull requests after a working day, not drafts, reviewed or fresh ones", () => {
  const items = needsYou(
    base({
      pulls: [
        pull(1),
        pull(2, { draft: true }),
        pull(3, { firstReviewAt: at(6) }),
        pull(4, { createdAt: at(7, 8) }),
        pull(5, { closedAt: at(6) }),
      ],
    }),
    null,
    now,
  );
  expect(items.map((i) => i.title)).toEqual(["PR 1"]);
  expect(items[0]!.detail).toBe("Pull request waiting 2 days for a reviewer.");
});

it("flags unmarked people, thin days and overload", () => {
  const s = base({
    presence: [
      { memberId: 1, day: day(7), status: "office" },
      { memberId: 2, day: day(9), status: "vacation" },
      { memberId: 3, day: day(9), status: "sick" },
    ],
  });
  expect(thinDays(s, day(7), day(14))).toEqual([{ day: day(9), present: 1 }]);
  const plan = {
    members: [
      { memberId: 1, assigned: 9, likely: 4, high: 5, basis: "own" },
      { memberId: 2, assigned: 9, likely: 4, high: 5, basis: "own" },
    ],
  } as unknown as SprintPlan;
  const items = needsYou(s, { name: "S2", plan }, now);
  expect(items.map((i) => i.title)).toEqual([
    "S2 work is unevenly spread",
    "Only 1 of 3 in on Fri 9 Jan",
    "2 people not marked today",
  ]);
  expect(items[0]!.href).toBe("/planner");
});

it("lists blocked work in the running sprint first, by task, however it is assigned", () => {
  const s = base({
    sprints: [
      { id: 1, name: "S1", state: "active", startAt: null, endAt: null },
      { id: 2, name: "S2", state: "closed", startAt: null, endAt: null },
    ],
    issues: [
      issue("A-1", { status: "BLOCKED", assigneeId: null, sprintId: 1 }),
      issue("A-2", { status: "Blocked", statusCategory: "done", sprintId: 1 }),
      issue("A-3", { status: "Blocked", sprintId: 2 }),
      issue("A-4", { status: "Blocked", sprintId: null }),
      issue("A-5", { status: "Blocked", sprintId: 1, createdAt: at(6) }),
    ],
    transitions: [{ issueKey: "A-1", at: at(5), from: "In Progress", to: "BLOCKED" }],
    pulls: [pull(1)],
  });
  const items = needsYou(s, null, now);
  expect(items.map((i) => i.title)).toEqual(["A-1 Thing", "A-5 Thing", "PR 1"]);
  expect(items[0]!.detail).toBe("Blocked for 2 days.");
  expect(items[1]!.detail).toBe("Blocked for 1 day.");
});

it("keeps a ticket in a waiting status on every screen, aged from the move into the first blocked status", () => {
  const s = base({
    settings: { ...base().settings, blockedStatuses: ["Blocked", "On hold"] },
    sprints: [{ id: 1, name: "S1", state: "active", startAt: null, endAt: null }],
    issues: [
      ...usual(),
      issue("A-0", { assigneeId: "j1" }),
      issue("A-1", { status: "On hold", assigneeId: "j1", sprintId: 1 }),
    ],
    transitions: [
      ...usualMoves,
      { issueKey: "A-0", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(2), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-1", at: at(6), from: "Blocked", to: "On hold" },
    ],
  });
  const items = needsYou(s, null, now);
  expect(items).toContainEqual(
    expect.objectContaining({ kind: "blocked", title: "A-1 Thing", detail: "Blocked for 2 days." }),
  );
  expect(items).toContainEqual(expect.objectContaining({ kind: "slow", title: "A-0 Thing" }));

  const rows = todayPeople(s, now).find((p) => p.member?.id === 1)!.rows;
  expect(rows[0]?.ticket).toBe("A-1");
  expect(rows[0]?.state).toBe("blocked");
  expect(rows[0]?.over).toBe(false);

  const st = standup(s, now);
  expect(st.rows[0]!.now.map((f) => f.issue.key)).toContain("A-1");
  const text = standupText(st, day(7));
  expect(text).toContain("- Blocked: A-1 Thing");
  expect(text).not.toMatch(/Ana Lee\n- No tracked work/);

  const ana = memberStats(s, day(1), day(7), now).find((x) => x.memberId === 1)!;
  expect(ana.inProgress.map((f) => f.issue.key)).toContain("A-1");
});

it("ages a blocked ticket from its latest move when that status was renamed since", () => {
  const s = base({
    sprints: [{ id: 1, name: "S1", state: "active", startAt: null, endAt: null }],
    issues: [issue("A-1", { status: "Blocked", sprintId: 1, createdAt: at(1) })],
    transitions: [{ issueKey: "A-1", at: at(5), from: "In Progress", to: "Impediment" }],
  });
  const items = needsYou(s, null, now);
  expect(items).toEqual([
    expect.objectContaining({ kind: "blocked", title: "A-1 Thing", detail: "Blocked for 2 days." }),
  ]);
});

it("lists a sprint ticket moved straight to Blocked, never in development, the same way", () => {
  const s = base({
    sprints: [{ id: 1, name: "S1", state: "active", startAt: null, endAt: null }],
    issues: [issue("A-1", { status: "Blocked", assigneeId: "j2", sprintId: 1 })],
    transitions: [{ issueKey: "A-1", at: at(5), from: "To Do", to: "Blocked" }],
  });
  expect(needsYou(s, null, now)).toEqual([
    expect.objectContaining({ kind: "blocked", title: "A-1 Thing", detail: "Blocked for 2 days." }),
  ]);
  expect(standupText(standup(s, now), day(7))).toContain("Bo Ek\n- Blocked: A-1 Thing");
});

/** Three quick finished tasks set the usual time, so a task under way for days is slow. */
const usual = (): Issue[] =>
  ["S-1", "S-2", "S-3"].map((key) =>
    issue(key, {
      status: "Done",
      statusCategory: "done",
      assigneeId: "j2",
      resolvedAt: at(5, 17),
    }),
  );
const usualMoves: Transition[] = ["S-1", "S-2", "S-3"].flatMap((issueKey) => [
  { issueKey, at: at(5, 9), from: "To Do", to: "In Progress" },
  { issueKey, at: at(5, 17), from: "In Progress", to: "Done" },
]);

it("lists each slow task on its own, longest first", () => {
  const s = base({
    issues: [...usual(), issue("A-1", { url: "u/A-1" }), issue("A-2", { url: "u/A-2" })],
    transitions: [
      ...usualMoves,
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-2", at: at(2), from: "To Do", to: "In Progress" },
    ],
  });
  const items = needsYou(s, null, now);
  expect(items.map((i) => i.title)).toEqual(["A-1 Thing", "A-2 Thing"]);
  expect(items[0]!.href).toBe("u/A-1");
});

it("shows a task once, as blocked, even when it is also slow and waiting for review", () => {
  const s = base({
    settings: { ...base().settings, devStatuses: ["In Progress", "Blocked"] },
    sprints: [{ id: 1, name: "S1", state: "active", startAt: null, endAt: null }],
    issues: [...usual(), issue("A-1", { status: "Blocked", sprintId: 1 })],
    transitions: [
      ...usualMoves,
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(5), from: "In Progress", to: "Blocked" },
    ],
    pulls: [pull(1, { issueKey: "A-1" })],
  });
  const items = needsYou(s, null, now);
  expect(items.map((i) => i.title)).toEqual(["A-1 Thing"]);
  expect(items[0]!.detail).toBe("Blocked for 2 days.");
});

it("keeps the longest waiting pull request for each task", () => {
  const s = base({
    pulls: [pull(1, { issueKey: "A-2" }), pull(2, { issueKey: "A-2", createdAt: at(1) }), pull(3)],
  });
  const items = needsYou(s, null, now);
  expect(items.map((i) => i.title)).toEqual(["PR 2", "PR 3"]);
  expect(items[0]!.detail).toBe("Pull request waiting 4 days for a reviewer.");
});

it("never names a person in work items or the sprint-load line", () => {
  const s = base({
    sprints: [{ id: 1, name: "S1", state: "active", startAt: null, endAt: null }],
    issues: [
      ...usual(),
      issue("A-1", { status: "Blocked", assigneeId: null, sprintId: 1 }),
      issue("A-2", { assigneeId: "j2" }),
    ],
    transitions: [
      ...usualMoves,
      { issueKey: "A-1", at: at(5), from: "In Progress", to: "Blocked" },
      { issueKey: "A-2", at: at(2), from: "To Do", to: "In Progress" },
    ],
    pulls: [pull(1)],
  });
  const plan = {
    members: [
      { memberId: 1, assigned: 9, likely: 4, high: 5, basis: "own" },
      { memberId: 2, assigned: 9, likely: 4, high: 5, basis: "own" },
    ],
  } as unknown as SprintPlan;
  const items = needsYou(s, { name: "S2", plan }, now);
  expect(items.length).toBeGreaterThan(3);
  for (const i of items) expect(`${i.title} ${i.detail}`).not.toMatch(/\b(Ana|Lee|Bo|Ek|Cy|Fox)\b/);
});

it("builds standup from the previous working day and lists who is away", () => {
  const s = base({
    issues: [
      issue("A-1", { status: "Done", statusCategory: "done" }),
      issue("A-2"),
      issue("A-3", { status: "Done", statusCategory: "done" }),
    ],
    transitions: [
      { issueKey: "A-1", at: at(8), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(9), from: "In Progress", to: "Done" },
      { issueKey: "A-2", at: at(9), from: "To Do", to: "In Progress" },
      { issueKey: "A-3", at: at(6), from: "To Do", to: "In Progress" },
      { issueKey: "A-3", at: at(7), from: "In Progress", to: "Done" },
    ],
    presence: [{ memberId: 3, day: day(12), status: "vacation" }],
  });
  const st = standup(s, new Date(2026, 0, 12, 10)); // Monday looks back to Friday
  expect(st.since).toBe(day(9));
  expect(st.rows[0]!.finished.map((f) => f.issue.key)).toEqual(["A-1"]);
  expect(st.rows[0]!.now.map((f) => f.issue.key)).toEqual(["A-2"]);
  expect(st.away.map((a) => a.member.name)).toEqual(["Cy Fox"]);
  expect(standupText(st, day(12))).toContain(
    "Ana Lee\n- Finished: A-1 Thing\n- In progress: A-2 Thing\n\nBo Ek\n- No tracked work\n\nAway: Cy Fox",
  );
});

it("says in review for work in a review status, slow or not", () => {
  const s = base({
    settings: { ...base().settings, reviewStatuses: ["Code Review"] },
    issues: [
      ...usual(),
      issue("A-1", { status: " code review ", assigneeId: "j1" }),
      issue("A-2", { status: "Code Review", assigneeId: "j3" }),
      issue("A-3", { status: "In Progress", assigneeId: "j3" }),
    ],
    transitions: [
      ...usualMoves,
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(5), from: "In Progress", to: "Code Review" },
      { issueKey: "A-2", at: at(7), from: "To Do", to: "In Progress" },
      { issueKey: "A-2", at: at(7, 9), from: "In Progress", to: "Code Review" },
      { issueKey: "A-3", at: at(7), from: "To Do", to: "In Progress" },
    ],
  });
  const st = standup(s, now);
  const flows = st.rows.flatMap((r) => r.now);
  const find = (key: string) => flows.find((f) => f.issue.key === key)!;
  expect(find("A-1")).toMatchObject({ late: true, inReview: true });
  expect(find("A-2")).toMatchObject({ late: false, inReview: true });
  expect(find("A-3")).toMatchObject({ late: false, inReview: false });
  expect(standupNote(find("A-1"))).toMatch(/^A-1, in review, .+ so far$/);
  expect(standupNote(find("A-3"))).toMatch(/^A-3, (less than a day|\d+ days?)$/);
  const text = standupText(st, day(7));
  expect(text).toContain("- In review: A-1 Thing (longer than usual)");
  expect(text).toContain("- In review: A-2 Thing");
  expect(text).toContain("- In progress: A-3 Thing");
});

it("shows on Standup the same blocked time as Today, not the days under way", () => {
  const s = base({
    issues: [issue("A-1", { status: "Blocked" })],
    transitions: [
      { issueKey: "A-1", at: at(1), from: "To Do", to: "In Progress" },
      { issueKey: "A-1", at: at(5), from: "In Progress", to: "Blocked" },
    ],
    presence: [...base().presence, { memberId: 1, day: day(6), status: "vacation" }],
  });
  expect(standupNote(standup(s, now).rows[0]!.now[0]!)).toBe("A-1, blocked for 2 days");
  expect(needsYou(s, null, now)).toContainEqual(expect.objectContaining({ detail: "Blocked for 2 days." }));
});

it("suggests a break only with 90 days of records and no vacation booked", () => {
  const old = { memberId: 1, day: "2025-09-01", status: "office" as const };
  expect(talkingPoints(base({ presence: [old] }), 1, now)).toHaveLength(1);
  expect(talkingPoints(base({ presence: [old, { memberId: 1, day: day(20), status: "vacation" }] }), 1, now)).toEqual(
    [],
  );
  expect(talkingPoints(base(), 1, now)).toEqual([]);
});

const dateLine = (d: number) => formatDay(day(d), { weekday: "long", day: "numeric", month: "long" });

it("copies the date, headcount, sprint and work as plain text", () => {
  const s = base({
    sprints: [{ id: 1, name: "S1", state: "active", startAt: null, endAt: null }],
    issues: [issue("A-1", { status: "Blocked", sprintId: 1 })],
    transitions: [{ issueKey: "A-1", at: at(5), from: "In Progress", to: "Blocked" }],
  });
  const plan = {
    assigned: 10,
    unassigned: 4,
    likely: 15,
    high: 20,
    members: [{ basis: "own" }],
  } as unknown as SprintPlan;
  expect(todayText(day(7), headcount(s, day(7)), sprintWords("S1", plan, 3), workItems(s, now))).toBe(
    [
      dateLine(7),
      "",
      "3 of 3 in, 0 away, 0 not marked.",
      "S1 is on track. 14 tickets left and 3 working days to go.",
      "",
      "Needs attention:",
      "- A-1 Thing: Blocked for 2 days.",
    ].join("\n"),
  );
});

it("copies only the date and headcount when there is no Jira", () => {
  const s = base();
  expect(todayText(day(7), headcount(s, day(7)), null, workItems(s, now))).toBe(
    [dateLine(7), "", "3 of 3 in, 0 away, 0 not marked."].join("\n"),
  );
});

it("counts in, away and not marked for active people only, with no names or reasons", () => {
  const s = base({
    members: [...base().members, { ...member(4, "Dan Gil"), active: false }],
    presence: [
      { memberId: 1, day: day(7), status: "office" },
      { memberId: 2, day: day(7), status: "sick" },
      { memberId: 4, day: day(7), status: "office" },
    ],
  });
  expect(headcount(s, day(7))).toEqual({ total: 3, here: 1, away: 1, unmarked: 1, title: "1 of 3 in today" });
  const text = todayText(day(7), headcount(s, day(7)), null, workItems(s, now));
  expect(text).toContain("1 of 3 in, 1 away, 1 not marked.");
  expect(text).not.toMatch(/\b(Ana|Lee|Bo|Ek|Cy|Fox|Dan|Gil)\b|sick|vacation/i);
});

it("caps the work lines at five and says how many more there are", () => {
  const s = base({ pulls: [1, 2, 3, 4, 5, 6, 7].map((n) => pull(n)) });
  const text = todayText(day(7), headcount(s, day(7)), null, workItems(s, now));
  expect(text.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(6);
  expect(text).toContain("- PR 5: Pull request waiting 2 days for a reviewer.\n- And 2 more");
  expect(text).not.toContain("PR 6");
});

it("gives the page title on a non-working day with no marks", () => {
  const s = base();
  expect(headcount(s, day(10)).title).toBe("Nobody is due in today");
  expect(todayText(day(10), headcount(s, day(10)), null, [])).toBe(
    [dateLine(10), "", "Nobody is due in today."].join("\n"),
  );
  const holidays = base({ holidays: [{ day: day(8), name: "Company Day" }] });
  expect(todayText(day(8), headcount(holidays, day(8)), null, [])).toBe(
    [dateLine(8), "", "Today is Company Day."].join("\n"),
  );
});

it("counts the day only when it is a working day or someone active is marked", () => {
  const s = base();
  expect(isCount(headcount(s, day(7)))).toBe(true);
  expect(isCount(headcount(s, day(10)))).toBe(false);
  const holiday = base({ holidays: [{ day: day(8), name: "Company Day" }] });
  expect(isCount(headcount(holiday, day(8)))).toBe(false);
  const vacation = base({ presence: [{ memberId: 1, day: day(10), status: "vacation" }] });
  expect(isCount(headcount(vacation, day(10)))).toBe(true);
  const inactiveOnly = base({
    members: [member(1, "Ana Lee"), member(2, "Bo Ek"), { ...member(3, "Cy Fox"), active: false }],
    presence: [{ memberId: 3, day: day(10), status: "office" }],
  });
  expect(isCount(headcount(inactiveOnly, day(10)))).toBe(false);
});

it("words the sprint line for a plan with no basis, and for no working days left", () => {
  const none = {
    assigned: 1,
    unassigned: 0,
    likely: 4,
    high: 5,
    members: [{ basis: "none" }],
  } as unknown as SprintPlan;
  expect(sprintWords("S1", none, 4).title).toBe("S1 is running");
  const one = { assigned: 1, unassigned: 0, likely: 4, high: 5, members: [{ basis: "own" }] } as unknown as SprintPlan;
  expect(sprintWords("S1", one, 0).left).toBe("1 ticket left and no working days to go.");
});

const grouped = (id: number, name: string, groupName: string, over: Partial<Member> = {}): Member => ({
  ...member(id, name),
  groupName,
  ...over,
});

it("gives one count per group in name order, with people without a group last", () => {
  const s = base({
    members: [
      grouped(1, "Ana Lee", "North"),
      grouped(2, "Bo Ek", "North"),
      grouped(3, "Cy Fox", "South"),
      grouped(4, "Di Gu", "East"),
      grouped(5, "Ed Hu", "West"),
      grouped(6, "Fi Ita", ""),
      grouped(7, "Gu Jo", "North", { active: false }),
    ],
    presence: [
      { memberId: 1, day: day(7), status: "office" },
      { memberId: 2, day: day(7), status: "sick" },
      { memberId: 3, day: day(7), status: "office" },
      { memberId: 4, day: day(7), status: "office" },
      { memberId: 5, day: day(7), status: "vacation" },
    ],
  });
  const groups = teamGroups(s, day(7));
  expect(groups.map((g) => g.title)).toEqual([
    "East: 1 of 1 in",
    "North: 1 of 2 in",
    "South: 1 of 1 in",
    "West: 0 of 1 in",
    "No group: 0 of 1 in",
  ]);
  const head = headcount(s, day(7));
  expect(groups.reduce((n, g) => n + g.here, 0)).toBe(head.here);
  expect(groups.reduce((n, g) => n + g.total, 0)).toBe(head.total);
  expect(groups.at(-1)?.name).toBe("No group");
});

it("merges names that differ only in case or spacing, keeping the first spelling", () => {
  const s = base({
    members: [grouped(1, "Ana Lee", "north"), grouped(2, "Bo Ek", " NORTH "), grouped(3, "Cy Fox", "South")],
  });
  expect(teamGroups(s, day(7)).map((g) => [g.name, g.total])).toEqual([
    ["north", 2],
    ["South", 1],
  ]);
  expect(teamGroups(s, day(7))[0]!.members.map((m) => m.id)).toEqual([1, 2]);
});

it("sorts numbers inside group names naturally", () => {
  const s = base({
    members: [grouped(1, "Ana Lee", "Team 10"), grouped(2, "Bo Ek", "Team 2")],
  });
  expect(teamGroups(s, day(7)).map((g) => g.name)).toEqual(["Team 2", "Team 10"]);
});

it("shows no groups unless two are named, and then the copied text matches the page", () => {
  const one = base({ members: [grouped(1, "Ana Lee", "North"), grouped(2, "Bo Ek", ""), member(3, "Cy Fox")] });
  expect(teamGroups(one, day(7))).toEqual([]);
  expect(todayText(day(7), headcount(one, day(7)), null, [], teamGroups(one, day(7)))).toBe(
    todayText(day(7), headcount(one, day(7)), null, []),
  );
  expect(teamGroups(base(), day(7))).toEqual([]);
});

it("lists group counts under the headcount line, with no names and no percentages", () => {
  const s = base({
    members: [
      grouped(1, "Ana Lee", "North"),
      grouped(2, "Bo Ek", "North"),
      grouped(3, "Cy Fox", "South"),
      grouped(4, "Di Gu", "East"),
      grouped(5, "Ed Hu", "West"),
      grouped(6, "Fi Ita", ""),
    ],
    presence: [
      { memberId: 1, day: day(7), status: "office" },
      { memberId: 2, day: day(7), status: "sick" },
      { memberId: 3, day: day(7), status: "office" },
      { memberId: 4, day: day(7), status: "office" },
      { memberId: 5, day: day(7), status: "vacation" },
    ],
  });
  const text = todayText(day(7), headcount(s, day(7)), null, [], teamGroups(s, day(7)));
  expect(text).toBe(
    [
      dateLine(7),
      "",
      "3 of 6 in, 2 away, 1 not marked.",
      "- East: 1 of 1 in",
      "- North: 1 of 2 in",
      "- South: 1 of 1 in",
      "- West: 0 of 1 in",
      "- No group: 0 of 1 in",
    ].join("\n"),
  );
  expect(text).not.toMatch(/%|\b(Ana|Lee|Bo|Ek|Cy|Fox|Di|Gu|Ed|Hu|Fi|Ita)\b/);
});

it("says group size instead of a count on a day off with nobody marked", () => {
  const s = base({
    members: [grouped(1, "Ana Lee", "North"), grouped(2, "Bo Ek", "North"), grouped(3, "Cy Fox", "South")],
    presence: [],
  });
  expect(teamGroups(s, day(10)).map((g) => g.title)).toEqual(["North: 2 people", "South: 1 person"]);
  expect(todayText(day(10), headcount(s, day(10)), null, [], teamGroups(s, day(10)))).toBe(
    [dateLine(10), "", "Nobody is due in today."].join("\n"),
  );
});
