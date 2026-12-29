import { describe, expect, it } from "vitest";
import { type AnswerData, answer, parseQuery, type Query, WHATS } from "@/lib/ask";
import { reviewFigures, teamFigures } from "@/lib/reviews";
import type {
  Issue,
  Meeting,
  MeetingPoint,
  Member,
  PresenceEntry,
  PullActivity,
  PullRequest,
  Snapshot,
  Transition,
  Voice,
} from "@/lib/types";

/** Local time in January 2026. The 5th is a Monday; the 14th, the fixed "now", is a Wednesday. */
const at = (day: number, hour = 12) => new Date(2026, 0, day, hour).toISOString();
const NOW = new Date(2026, 0, 14, 12);
const PAST = { start: "2026-01-05", end: "2026-01-11" };
const CURRENT = { start: "2026-01-12", end: "2026-01-16" };

const ana: Member = {
  id: 1,
  name: "Ana",
  role: "",
  groupName: "",
  focus: 100,
  jiraAccountId: "j1",
  githubLogin: "Ana",
  active: true,
};
const ben: Member = { ...ana, id: 2, name: "Ben", jiraAccountId: "j2", githubLogin: "Ben" };
const members = [ana, ben];

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    members,
    presence: [],
    holidays: [],
    issues: [],
    transitions: [],
    pulls: [],
    sprints: [],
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
  };
}

const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: key,
  type: "Story",
  status: "Done",
  statusCategory: "done",
  assigneeId: "j1",
  points: 3,
  createdAt: at(1),
  resolvedAt: null,
  sprintId: null,
  url: `https://jira.example/${key}`,
  ...over,
});
const move = (issueKey: string, day: number, to: string, from: string): Transition => ({
  issueKey,
  at: at(day),
  from,
  to,
});
const pr = (n: number, over: Partial<PullRequest> = {}): PullRequest => ({
  id: `a/b#${n}`,
  repo: "a/b",
  number: n,
  title: `PR ${n}`,
  author: "Ana",
  createdAt: at(2),
  firstReviewAt: null,
  mergedAt: null,
  closedAt: null,
  additions: 1,
  deletions: 1,
  draft: false,
  issueKey: null,
  url: `https://github.example/a/b/pull/${n}`,
  ...over,
});
const query = (over: Partial<Query> = {}): Query => ({
  who: "team",
  what: "tickets",
  period: PAST,
  states: [],
  quietDays: null,
  view: "list",
  ...over,
});
const data = (over: Partial<AnswerData> = {}): AnswerData => ({
  snapshot: snap(),
  activity: [],
  meetings: [],
  voices: [],
  points: [],
  ...over,
});
const keysOf = (items: { kind: string }[]) =>
  items.map((i) => ("key" in i ? i.key : "id" in i ? i.id : "pointId" in i ? i.pointId : i.kind));

describe("parseQuery", () => {
  it("applies the defaults", () => {
    expect(parseQuery({ what: "tickets", period: PAST }, members)).toEqual({
      ok: true,
      query: { who: "team", what: "tickets", period: PAST, states: [], quietDays: null, view: "list" },
    });
  });

  it("rejects each bad question with a message", () => {
    const base = { what: "tickets", period: PAST };
    const bad: unknown[] = [
      null,
      [],
      "tickets",
      { ...base, extra: 1 },
      { ...base, period: { ...PAST, zone: "UTC" } },
      { what: "sprints", period: PAST },
      { what: "tickets" },
      { ...base, who: [] },
      { ...base, who: [99] },
      { ...base, who: "everyone" },
      { ...base, period: { start: "2026-01-12", end: "2026-01-05" } },
      { ...base, period: { start: "2026-02-30", end: "2026-03-01" } },
      { ...base, period: { start: "2025-01-01", end: "2026-01-02" } },
      { ...base, states: ["done"] },
      { ...base, quietDays: 0 },
      { ...base, quietDays: 366 },
      { ...base, quietDays: 1.5 },
      { ...base, what: "pulls", quietDays: 3, states: ["finished"] },
      { ...base, what: "presence", states: ["finished"] },
      { ...base, what: "presence", quietDays: 3 },
      { ...base, what: "meetings", view: "chart" },
      { ...base, view: "pie" },
      { ...base, view: { toString: 1 } },
      { ...base, states: [{ toString: 1 }] },
      { ...base, period: { start: "1969-12-31", end: "1969-12-31" } },
      { ...base, period: { start: "9999-12-31", end: "9999-12-31" } },
    ];
    for (const input of bad) {
      const r = parseQuery(input, members);
      expect(r.ok, JSON.stringify(input)).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
  });

  it("dedupes who and states", () => {
    const r = parseQuery(
      { what: "tickets", period: PAST, who: [2, 1, 2], states: ["blocked", "blocked", "finished"] },
      members,
    );
    expect(r.ok && r.query.who).toEqual([2, 1]);
    expect(r.ok && r.query.states).toEqual(["blocked", "finished"]);
  });
});

describe("answer: tickets", () => {
  it("keeps finished tickets on the period's edges only", () => {
    const issues = [
      issue("A-1", { resolvedAt: at(5) }),
      issue("A-2", { resolvedAt: at(4) }),
      issue("A-3", { resolvedAt: at(11) }),
      issue("A-4", { resolvedAt: at(12) }),
    ];
    const r = answer(query(), data({ snapshot: snap({ issues }) }), NOW);
    expect(keysOf(r.items)).toEqual(["A-1", "A-3"]);
    expect(r.groups[0]?.counts).toEqual({ finished: 2 });
  });

  it("gives no in-progress or blocked count for a past period, and says why", () => {
    // Ana's ticket was in progress last week and is finished now: last week's state is not known, only the finish.
    const issues = [issue("E-1", { status: "Done", statusCategory: "done", resolvedAt: at(13) })];
    const transitions = [move("E-1", 6, "In Progress", "To Do")];
    const r = answer(query(), data({ snapshot: snap({ issues, transitions }) }), NOW);
    expect(r.items).toEqual([]);
    expect(r.groups[0]?.counts).toEqual({ finished: 0 });
    expect(r.groups[0]?.counts).not.toHaveProperty("inProgress");
    expect(r.notes).toContainEqual({ code: "currentOnly" });
  });

  it("keeps blocked and in progress apart, and gives currentOnly for a past period", () => {
    const issues = [
      issue("B-1", { status: "Blocked", statusCategory: "doing" }),
      issue("C-1", { status: "In Progress", statusCategory: "doing" }),
    ];
    const transitions = [
      move("B-1", 2, "In Progress", "To Do"),
      move("B-1", 6, "Blocked", "In Progress"),
      move("C-1", 2, "In Progress", "To Do"),
    ];
    const s = snap({ issues, transitions });

    const past = answer(query(), data({ snapshot: s }), NOW);
    expect(past.items).toEqual([]);
    expect(past.notes.map((n) => n.code)).toContain("currentOnly");

    const now = answer(query({ period: CURRENT }), data({ snapshot: s }), NOW);
    expect(keysOf(now.items)).toEqual(["C-1", "B-1"]);
    expect(now.items.map((i) => (i.kind === "ticket" ? i.state : ""))).toEqual(["inProgress", "blocked"]);
    expect(now.groups[0]?.counts).toEqual({ finished: 0, inProgress: 1, blocked: 1 });
    expect(now.notes.map((n) => n.code)).not.toContain("currentOnly");
  });

  it("writes a usual time that rounds to one as a day, not days", () => {
    // Five finished tickets, one working day each, give a p85 of about one day for an open ticket with no estimate.
    const done = ["F-1", "F-2", "F-3", "F-4", "F-5"].map((key) => issue(key, { resolvedAt: at(6) }));
    const transitions = done.flatMap((i) => [
      move(i.key, 5, "In Progress", "To Do"),
      move(i.key, 6, "Done", "In Progress"),
    ]);
    const open = issue("W-9", { status: "In Progress", statusCategory: "doing", points: null, resolvedAt: null });
    transitions.push(move("W-9", 12, "In Progress", "To Do"));
    const r = answer(
      query({ period: CURRENT, states: ["inProgress"] }),
      data({ snapshot: snap({ issues: [...done, open], transitions }) }),
      NOW,
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ key: "W-9", effort: "usually up to 1 day" });
  });

  it("writes a usual time that rounds to zero as less than a day, not 0 days", () => {
    // Five finished tickets, one hour of work each, give a p85 under 0.05 working days for an open ticket with no estimate.
    const done = ["F-1", "F-2", "F-3", "F-4", "F-5"].map((key) => issue(key, { resolvedAt: at(6) }));
    const transitions = done.flatMap((i) => [
      { ...move(i.key, 6, "In Progress", "To Do"), at: at(6, 11) },
      { ...move(i.key, 6, "Done", "In Progress"), at: at(6, 12) },
    ]);
    const open = issue("W-9", { status: "In Progress", statusCategory: "doing", points: null, resolvedAt: null });
    transitions.push(move("W-9", 12, "In Progress", "To Do"));
    const r = answer(
      query({ period: CURRENT, states: ["inProgress"] }),
      data({ snapshot: snap({ issues: [...done, open], transitions }) }),
      NOW,
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ key: "W-9", effort: "usually less than a day" });
  });

  it("skips weekends when it counts quiet days, and counts missing updates as unknown", () => {
    // Friday 9th noon to Wednesday 14th noon: Friday half, weekend none, Monday and Tuesday, Wednesday half = 3.
    const issues = [
      issue("C-1", { status: "In Progress", statusCategory: "doing", updatedAt: at(9) }),
      issue("D-1", { status: "In Progress", statusCategory: "doing" }),
    ];
    const transitions = [move("C-1", 2, "In Progress", "To Do"), move("D-1", 2, "In Progress", "To Do")];
    const s = data({ snapshot: snap({ issues, transitions }) });
    const wide = { start: "2026-01-05", end: "2026-01-16" };

    const three = answer(query({ period: wide, quietDays: 3 }), s, NOW);
    expect(keysOf(three.items)).toEqual(["C-1"]);
    const quiet = three.items.map((i) => ("quiet" in i ? i.quiet : undefined));
    expect(quiet).toHaveLength(1);
    expect(quiet[0]).toBeCloseTo(3);
    expect(three.notes).toContainEqual({ code: "unknownUpdate", count: 1 });

    const four = answer(query({ period: wide, quietDays: 4 }), s, NOW);
    expect(four.items).toEqual([]);
  });

  it("counts no-link and no-data as null counts with a note, never 0", () => {
    const cy: Member = { ...ana, id: 3, name: "Cy", jiraAccountId: null, githubLogin: null };
    const withCy = answer(
      query(),
      data({ snapshot: snap({ members: [ana, ben, cy], issues: [issue("A-1", { resolvedAt: at(5) })] }) }),
      NOW,
    );
    expect(withCy.groups.map((g) => g.name)).toEqual(["Ana", "Ben", "Cy"]);
    expect(withCy.groups[1]?.counts).toEqual({ finished: 0 });
    expect(withCy.groups[2]?.counts).toBeNull();
    expect(withCy.notes).toContainEqual({ code: "notLinked", memberIds: [3] });

    const empty = answer(query(), data(), NOW);
    expect(empty.items).toEqual([]);
    expect(empty.groups.every((g) => g.counts === null)).toBe(true);
    expect(empty.notes).toContainEqual({ code: "noData" });
  });

  it("lists people in name order even when the second person has more work", () => {
    const issues = [
      issue("A-1", { resolvedAt: at(9), assigneeId: "j1" }),
      issue("B-1", { resolvedAt: at(5), assigneeId: "j2" }),
      issue("B-2", { resolvedAt: at(6), assigneeId: "j2" }),
      issue("B-3", { resolvedAt: at(7), assigneeId: "j2" }),
    ];
    const r = answer(query(), data({ snapshot: snap({ issues }) }), NOW);
    expect(r.groups.map((g) => g.name)).toEqual(["Ana", "Ben"]);
    expect(r.items.map((i) => i.memberId)).toEqual([1, 2, 2, 2]);
    expect(JSON.stringify(r)).not.toMatch(/rank|score/i);
  });

  it("orders the timeline by day, and the other views by person first", () => {
    const issues = [
      issue("Y-1", { resolvedAt: at(9), assigneeId: "j1" }),
      issue("W-1", { resolvedAt: at(5), assigneeId: "j2" }),
    ];
    const s = data({ snapshot: snap({ issues }) });
    expect(keysOf(answer(query(), s, NOW).items)).toEqual(["Y-1", "W-1"]);
    expect(keysOf(answer(query({ view: "timeline" }), s, NOW).items)).toEqual(["W-1", "Y-1"]);
  });

  it("adds partialHistory only before the synced window", () => {
    const s = snap({ settings: { ...snap().settings, jiraSyncedDays: 30 } });
    const old = answer(query({ period: { start: "2025-12-01", end: "2025-12-31" } }), data({ snapshot: s }), NOW);
    expect(old.notes.map((n) => n.code)).toContain("partialHistory");
    const recent = answer(query(), data({ snapshot: s }), NOW);
    expect(recent.notes.map((n) => n.code)).not.toContain("partialHistory");
  });

  it("answers 2,000 tickets", () => {
    const issues = Array.from({ length: 2000 }, (_, i) =>
      issue(`T-${i + 1}`, { resolvedAt: at(5), assigneeId: i % 2 ? "j2" : "j1" }),
    );
    const r = answer(query(), data({ snapshot: snap({ issues }) }), NOW);
    expect(r.items).toHaveLength(2000);
    expect(r.groups.map((g) => g.counts?.finished)).toEqual([1000, 1000]);
  });
});

describe("answer: pulls", () => {
  const pulls = [
    pr(1, { createdAt: at(2), mergedAt: at(7) }),
    pr(2, { createdAt: at(3) }),
    pr(3, { createdAt: at(4), closedAt: at(6) }),
  ];

  it("lists merged pulls in a past period and open pulls only while current", () => {
    const s = data({ snapshot: snap({ pulls }) });
    const past = answer(query({ what: "pulls" }), s, NOW);
    expect(keysOf(past.items)).toEqual(["a/b#1"]);
    expect(past.notes.map((n) => n.code)).toContain("currentOnly");

    const now = answer(query({ what: "pulls", period: CURRENT }), s, NOW);
    expect(keysOf(now.items)).toEqual(["a/b#2"]);
    expect(now.items[0]?.kind === "pull" && now.items[0].state).toBe("inProgress");
  });

  it("counts open pulls as quiet only from activity, and an open pull with none as unknown", () => {
    const activity: PullActivity[] = [
      {
        pullId: "a/b#2",
        readyAt: null,
        requests: [],
        reviews: [],
        comments: [{ author: "Ben", at: at(10), kind: "issue" }],
        commits: [],
      },
    ];
    const s = snap({ pulls: [pr(2, { createdAt: at(3) }), pr(4, { createdAt: at(4) })] });
    const r = answer(query({ what: "pulls", period: CURRENT, quietDays: 2 }), data({ snapshot: s, activity }), NOW);
    // Saturday comment to Wednesday noon: Monday, Tuesday and Wednesday half = 2.5 working days.
    expect(keysOf(r.items)).toEqual(["a/b#2"]);
    const quiet = r.items.map((i) => ("quiet" in i ? i.quiet : undefined));
    expect(quiet).toHaveLength(1);
    expect(quiet[0]).toBeCloseTo(2.5);
    expect(r.notes).toContainEqual({ code: "unknownUpdate", count: 1 });
    expect(r.notes.map((n) => n.code)).toContain("activityOnly");
  });

  it("counts a pull from its creation or ready time, so a new pull is never quiet for days", () => {
    const activity: PullActivity[] = [
      {
        // Opened today, with a commit from the 5th.
        pullId: "a/b#5",
        readyAt: null,
        requests: [],
        reviews: [],
        comments: [],
        commits: [{ at: at(5), checks: null, checkedAt: null }],
      },
      {
        // Old, but marked ready today.
        pullId: "a/b#6",
        readyAt: at(14, 9),
        requests: [],
        reviews: [],
        comments: [],
        commits: [{ at: at(3), checks: null, checkedAt: null }],
      },
    ];
    const s = snap({ pulls: [pr(5, { createdAt: at(14, 9) }), pr(6, { createdAt: at(2) })] });
    const r = answer(query({ what: "pulls", period: CURRENT, quietDays: 2 }), data({ snapshot: s, activity }), NOW);
    expect(r.items).toEqual([]);
  });
});

describe("answer: reviews", () => {
  const activity: PullActivity[] = [
    {
      pullId: "a/b#1",
      readyAt: null,
      requests: [],
      reviews: [{ author: "Ben", state: "approved", at: at(6) }],
      comments: [],
      commits: [{ at: at(3), checks: null, checkedAt: null }],
    },
  ];

  it("gives the figures of reviewFigures and the total of teamFigures", () => {
    const s = snap({ pulls: [pr(1, { createdAt: at(2), mergedAt: at(7) }), pr(2, { createdAt: at(3) })] });
    const r = answer(query({ what: "reviews" }), data({ snapshot: s, activity }), NOW);
    const rows = reviewFigures(s, activity, PAST.start, PAST.end);
    expect(r.reviews?.rows).toEqual(rows);
    expect(r.reviews?.total).toEqual(teamFigures(rows));
    expect(r.items).toEqual([]);
    expect(r.notes).toContainEqual({ code: "partialActivity", count: 1 });
  });

  it("answers null with noData when there is no activity at all", () => {
    const r = answer(query({ what: "reviews" }), data(), NOW);
    expect(r.reviews).toBeNull();
    expect(r.notes).toContainEqual({ code: "noData" });
  });

  it("says not connected, not no data, for empty GitHub reviews and pulls while GitHub is off", () => {
    const off = data({ githubOff: true });
    expect(answer(query({ what: "reviews" }), off, NOW).notes).toContainEqual({ code: "notConnected" });
    expect(answer(query({ what: "pulls" }), off, NOW).notes).toContainEqual({ code: "notConnected" });
    expect(answer(query({ what: "tickets" }), off, NOW).notes).toContainEqual({ code: "noData" });
  });
});

describe("answer: presence", () => {
  it("counts office, sick and unmarked days, skipping weekends, holidays and future days", () => {
    const presence: PresenceEntry[] = [
      { memberId: 1, day: "2026-01-05", status: "office" },
      { memberId: 1, day: "2026-01-06", status: "sick" },
    ];
    const s = snap({ presence, holidays: [{ day: "2026-01-08", name: "Test holiday" }] });
    const wide = { start: "2026-01-05", end: "2026-01-16" };
    const r = answer(query({ what: "presence", period: wide }), data({ snapshot: s }), NOW);
    expect(r.items).toHaveLength(2);
    expect(r.groups[0]?.counts).toEqual({ office: 1, remote: 0, vacation: 0, sick: 1, other: 0, unmarked: 5 });
  });
});

describe("answer: meetings and tasks", () => {
  const meetings: Meeting[] = [
    { id: 1, title: "Standup", day: "2026-01-06", kind: "retro", seconds: 0, summary: "", missed: 0, unwritten: "" },
    { id: 2, title: "Empty", day: "2026-01-07", kind: "other", seconds: 0, summary: "", missed: 0, unwritten: "" },
  ];
  const voices: Voice[] = [
    { id: 1, meetingId: 1, label: "Speaker 1", memberId: 2, name: "", suggested: false },
    { id: 2, meetingId: 1, label: "Speaker 2", memberId: null, name: "Guest", suggested: false },
  ];
  const point = (id: number, over: Partial<MeetingPoint>): MeetingPoint => ({
    id,
    meetingId: 1,
    kind: "todo",
    text: `Task ${id}`,
    voiceId: null,
    memberId: null,
    owner: "",
    line: null,
    auto: false,
    done: false,
    ...over,
  });
  const points: MeetingPoint[] = [
    point(1, { memberId: 1 }),
    point(2, { voiceId: 1, done: true }),
    point(3, {}),
    point(4, { voiceId: 2 }),
    { ...point(5, {}), kind: "decision" },
  ];
  const s = data({ snapshot: snap(), meetings, voices, points });

  it("gives tasks their owner by person, by voice, or nobody, with who", () => {
    const tasks = answer(query({ what: "tasks", period: { start: "2026-01-05", end: "2026-01-16" } }), s, NOW);
    expect(tasks.items.map((i) => (i.kind === "task" ? [i.pointId, i.memberId, i.who] : null))).toEqual([
      [1, 1, "Ana"],
      [2, 2, "Ben"],
      [3, null, ""],
      [4, null, "Guest"],
    ]);
    const bens = answer(query({ what: "tasks", who: [2], period: { start: "2026-01-05", end: "2026-01-16" } }), s, NOW);
    expect(keysOf(bens.items)).toEqual([2]);
  });

  it("keeps a meeting only for the person who has a voice in it or a task", () => {
    const wide = { start: "2026-01-05", end: "2026-01-16" };
    const team = answer(query({ what: "meetings", period: wide }), s, NOW);
    expect(team.items.map((i) => (i.kind === "meeting" ? i.meetingId : null))).toEqual([1, 2]);
    expect(team.notes).not.toContainEqual({ code: "noData" });

    const one = answer(query({ what: "meetings", who: [1], period: wide }), s, NOW);
    expect(one.items.map((i) => (i.kind === "meeting" ? [i.meetingId, keysOf(i.tasks)] : null))).toEqual([[1, [1]]]);

    const two = answer(query({ what: "meetings", who: [2], period: wide }), s, NOW);
    expect(two.items.map((i) => (i.kind === "meeting" ? [i.meetingId, keysOf(i.tasks)] : null))).toEqual([[1, [2]]]);
  });

  it("lists open tasks from last week's meetings, with no currentOnly note", () => {
    const r = answer(query({ what: "tasks", states: ["inProgress"], period: PAST }), s, NOW);
    expect(keysOf(r.items)).toEqual([1, 3, 4]);
    expect(r.notes.map((n) => n.code)).not.toContain("currentOnly");
  });

  it("gives a task on a suggested name to nobody, and marks the name as not checked", () => {
    const suggestedVoice: Voice = {
      id: 3,
      meetingId: 1,
      label: "Speaker 3",
      memberId: 2,
      name: "Ben",
      suggested: true,
    };
    const sg = data({
      snapshot: snap(),
      meetings,
      voices: [...voices, suggestedVoice],
      points: [...points, point(6, { voiceId: 3 })],
    });
    const period = { start: "2026-01-05", end: "2026-01-16" };
    const all = answer(query({ what: "tasks", period }), sg, NOW);
    expect(all.items.map((i) => (i.kind === "task" ? [i.pointId, i.memberId, i.who] : null))).toContainEqual([
      6,
      null,
      "Ben, not checked",
    ]);
    const ben = answer(query({ what: "tasks", who: [2], period }), sg, NOW);
    expect(keysOf(ben.items)).toEqual([2]);
    expect(ben.groups.find((g) => g.memberId === 2)?.counts?.inProgress).toBe(0);
    expect(all.groups.find((g) => g.memberId === null)?.counts?.inProgress).toBe(3);
    const onlySuggested = data({
      snapshot: snap(),
      meetings,
      voices: [suggestedVoice],
      points: [point(6, { voiceId: 3 })],
    });
    expect(answer(query({ what: "meetings", who: [2], period }), onlySuggested, NOW).items).toEqual([]);
  });

  const qa: Member = { ...ana, id: 1, name: "Dana", role: "QA", jiraAccountId: "j1", githubLogin: "dana-qa" };
  const dev: Member = { ...ana, id: 2, name: "Dana", role: "Developer", jiraAccountId: "j2", githubLogin: "dana-dev" };
  const namesakes = (voices: Voice[], points: MeetingPoint[]) =>
    data({ snapshot: snap({ members: [qa, dev] }), meetings, voices, points });
  const jan = { start: "2026-01-05", end: "2026-01-16" };

  it("tells namesakes apart by role in a task's who", () => {
    const r = answer(
      query({ what: "tasks", period: jan }),
      namesakes(
        [{ id: 3, meetingId: 1, label: "Speaker 3", memberId: 2, name: "", suggested: false }],
        [point(1, { memberId: 1 }), point(2, { voiceId: 3 })],
      ),
      NOW,
    );
    // Ordered by the name shown, so the Developer comes first.
    expect(r.items.map((i) => (i.kind === "task" ? [i.pointId, i.who] : null))).toEqual([
      [2, "Dana (Developer)"],
      [1, "Dana (QA)"],
    ]);
  });

  it("tells namesakes apart by role in a suggested name's not checked", () => {
    const r = answer(
      query({ what: "tasks", period: jan }),
      namesakes(
        [{ id: 3, meetingId: 1, label: "Speaker 3", memberId: 1, name: "Dana", suggested: true }],
        [point(1, { voiceId: 3 })],
      ),
      NOW,
    );
    expect(r.items.map((i) => (i.kind === "task" ? [i.pointId, i.who] : null))).toEqual([
      [1, "Dana (QA), not checked"],
    ]);
  });
});

describe("answer with no data", () => {
  it("answers every subject without throwing", () => {
    for (const what of WHATS) {
      const r = answer(query({ what, view: "list" }), data(), NOW);
      expect(r.items, what).toEqual([]);
      // Presence has no source that can be missing, so it has no noData note.
      if (what !== "presence")
        expect(
          r.notes.map((n) => n.code),
          what,
        ).toContain("noData");
    }
  });
});
