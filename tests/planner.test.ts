import { describe, expect, it } from "vitest";
import { addDays, fromDay } from "@/lib/dates";
import { loadFacts, loadWords, planSprint } from "@/lib/planner";
import type { Issue, Member, MemberPlan, Snapshot, Transition } from "@/lib/types";

const now = new Date(2026, 2, 2, 12); // Monday 2 March 2026
const member = (id: number, name: string, focus = 100): Member => ({
  id,
  name,
  role: "",
  groupName: "",
  focus,
  jiraAccountId: `j${id}`,
  githubLogin: null,
  active: true,
});
const issue = (key: string, over: Partial<Issue>): Issue => ({
  key,
  summary: key,
  type: "Story",
  status: "Done",
  statusCategory: "done",
  assigneeId: "j1",
  points: null,
  estimate: 5,
  createdAt: "2026-01-01T00:00:00Z",
  resolvedAt: null,
  sprintId: null,
  url: "",
  ...over,
});

/** One issue estimated at 5 days, finished every week for 8 weeks by member 1. */
function snap(members: Member[], extra: Issue[] = [], history = true): Snapshot {
  const issues = [...extra],
    transitions: Transition[] = [];
  if (history)
    for (let w = 1; w <= 8; w++) {
      const monday = addDays("2026-03-02", -7 * w);
      const t = (n: number, to: string): Transition => ({
        issueKey: `H-${w}`,
        at: new Date(fromDay(addDays(monday, n)).getTime() + 12 * 36e5).toISOString(),
        from: "x",
        to,
      });
      issues.push(issue(`H-${w}`, {}));
      transitions.push(t(0, "In Progress"), t(3, "Done"));
    }
  return {
    members,
    issues,
    transitions,
    presence: [],
    holidays: [],
    pulls: [],
    sprints: [],
    settings: {
      workWeek: [1, 2, 3, 4, 5],
      devStatuses: ["In Progress"],
      reviewStatuses: ["In Review"],
      doneStatuses: ["Done"],
      blockedStatuses: ["Blocked"],
      historyDays: 57,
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
      estimateField: { id: "customfield_9", name: "Estimate" },
    },
  };
}
const range = { start: "2026-03-02", end: "2026-03-13", sprintId: 7 };
const todo = (key: string, assigneeId: string | null, estimate: number | null) =>
  issue(key, { status: "To Do", statusCategory: "todo", sprintId: 7, assigneeId, estimate });

describe("planSprint", () => {
  it("uses own history without focus, team average with it", () => {
    const p = planSprint(snap([member(1, "Ana", 50), member(2, "Bo", 50)]), range, now);
    const [a, b] = p.members;
    expect([a!.basis, a!.low, a!.likely, a!.high]).toEqual(["own", 10, 10, 10]);
    // team rate 40 / 41 days, times 10 days, times 0.5
    expect([b!.basis, b!.low, b!.likely, b!.high]).toEqual(["team", 4, 5, 6]);
  });
  it("says none when nobody has history", () => {
    const p = planSprint(snap([member(1, "Ana")], [], false), range, now);
    expect([p.members[0]!.basis, p.likely]).toEqual(["none", 0]);
    expect(p.advice.map((x) => x.title)).toContain("Not enough history for some estimates");
  });
  it("reports unassigned and missing estimates, never who is over or has room", () => {
    const s = snap(
      [member(1, "Ana"), member(2, "Bo")],
      [todo("S-1", "j1", 21), todo("S-2", null, 3), todo("S-3", "j2", null)],
    );
    const p = planSprint(s, range, now);
    expect([p.assigned, p.unassigned]).toEqual([21, 3]);
    expect(p.advice.some((x) => x.detail.startsWith("S-3 is not counted"))).toBe(true);
    expect(JSON.stringify(p.advice)).not.toMatch(/Ana has about|too many|Room for more work|Room to take/);
    expect(p.advice.length).toBeLessThanOrEqual(6);
    expect(JSON.stringify(p.advice)).not.toContain("\u2014");
  });
  it("sprint load is worded from the team figures, even if one person is over", () => {
    const s = snap([member(1, "Ana"), member(2, "Bo")], [todo("S-1", "j1", 14), todo("S-2", "j2", 6)]);
    const p = planSprint(s, range, now);
    expect(p.members[0]!.assigned).toBeGreaterThan(p.members[0]!.high);
    expect(p.assigned).toBe(20);
    expect(p.advice[0]!.title).toBe("Sprint load matches the usual figure");
    expect(JSON.stringify(p.advice)).not.toContain("Sprint load fits the estimate");
  });
  it("sprint load above the usual figure but within the range is worded so", () => {
    const s = snap([member(1, "Ana"), member(2, "Bo")], [todo("S-1", "j1", 15), todo("S-2", "j2", 6)]);
    const p = planSprint(s, range, now);
    expect(p.assigned).toBe(21);
    expect(p.advice[0]!.title).toBe("Sprint load is above the usual figure, still within the range");
  });
  it("states plain figures for each person", () => {
    const base: MemberPlan = {
      memberId: 1,
      workingDays: 10,
      availableDays: 10,
      low: 8,
      likely: 10,
      high: 12,
      assigned: 21,
      basis: "own",
    };
    expect(loadFacts(base, true, "days")).toBe("21 estimated days assigned, usually 10");
    expect(loadFacts({ ...base, assigned: 3 }, true, "days")).toBe("3 estimated days assigned, usually 10");
    expect(loadFacts({ ...base, assigned: 10 }, true, "days")).toBe("10 estimated days assigned, usually 10");
    expect(loadFacts({ ...base, basis: "team", assigned: 5 }, true, "days")).toBe(
      "5 estimated days assigned, team average 10",
    );
    expect(loadFacts(base, false)).toBe("Usually 10");
    expect(loadFacts({ ...base, basis: "team" }, false)).toBe("Team average 10");
  });
  it("keeps Away and No history yet, with assigned work beside them when above 0", () => {
    const none: MemberPlan = {
      memberId: 1,
      workingDays: 10,
      availableDays: 10,
      low: 0,
      likely: 0,
      high: 0,
      assigned: 4,
      basis: "none",
    };
    expect(loadFacts(none, true, "days")).toBe("4 estimated days assigned, no history yet");
    expect(loadFacts({ ...none, assigned: 0 }, true, "days")).toBe("No history yet");
    expect(loadFacts({ ...none, assigned: 4 }, false)).toBe("No history yet");
    const away = { ...none, basis: "own" as const, availableDays: 0, likely: 0, low: 0, high: 0 };
    expect(loadFacts({ ...away, assigned: 2 }, true, "days")).toBe("Away, 2 estimated days assigned");
    expect(loadFacts({ ...away, assigned: 0 }, true, "days")).toBe("Away");
  });
  it("reduces capacity for days off and flags long absences", () => {
    const s = snap([member(1, "Ana")]);
    s.presence = [2, 3, 4, 5].map((d) => ({ memberId: 1, day: `2026-03-0${d}`, status: "vacation" as const }));
    const p = planSprint(s, range, now);
    expect([p.members[0]!.workingDays, p.members[0]!.availableDays, p.members[0]!.likely]).toEqual([10, 6, 6]);
    expect(p.advice.some((x) => x.title.includes("away"))).toBe(true);
    expect(p.advice.find((x) => x.title.includes("away"))!.detail).toBe("Plan handovers early.");
  });
  it("names several people who are away without day counts", () => {
    const s = snap([member(1, "Ana"), member(2, "Bo")]);
    s.presence = [1, 2].flatMap((id) =>
      [2, 3, 4, 5].map((d) => ({ memberId: id, day: `2026-03-0${d}`, status: "vacation" as const })),
    );
    const p = planSprint(s, range, now);
    const away = p.advice.find((x) => x.title === "Several people are away for much of the sprint");
    expect(away!.detail).toBe("Ana and Bo are each out for much of it. Plan handovers early.");
  });
  it("names every ticket without an estimate, with no cap", () => {
    const extra = [1, 2, 3, 4, 5, 6, 7].map((n) => todo(`S-${n}`, "j1", null));
    const s = snap(
      [member(1, "Ana"), member(2, "Bo")],
      [
        ...extra,
        todo("S-8", "j1", 3),
        issue("S-9", { sprintId: 7, estimate: null }),
        issue("S-10", { sprintId: 8, estimate: null, status: "To Do", statusCategory: "todo" }),
      ],
    );
    const p = planSprint(s, range, now);
    const est = p.advice.find((x) => x.title === "7 sprint tickets have no estimate");
    expect(est!.detail).toBe("S-1, S-2, S-3, S-4, S-5, S-6 and S-7 are not counted in the load above.");
  });
  it("counts only the days the last Jira sync covered", () => {
    const s = snap([member(1, "Ana"), member(2, "Bo")]);
    s.presence = [
      { memberId: 1, day: "2025-12-01", status: "office" },
      { memberId: 2, day: "2025-12-01", status: "office" },
    ];
    const short = { ...s, settings: { ...s.settings, historyDays: 30 } };
    const widened = { ...s, settings: { ...s.settings, historyDays: 90, jiraSyncedDays: 30 } };
    expect(planSprint(widened, range, now)).toEqual(planSprint(short, range, now));
  });
  it("names a single ticket without an estimate", () => {
    const s = snap([member(1, "Ana"), member(2, "Bo")], [todo("S-1", "j1", null)]);
    const p = planSprint(s, range, now);
    const est = p.advice.find((x) => x.title === "1 sprint ticket has no estimate");
    expect(est!.detail).toBe("S-1 is not counted in the load above.");
  });
  it("does not know the assigned work of a person with no Jira account", () => {
    const s = snap([member(1, "Ana"), { ...member(2, "Bo"), jiraAccountId: null }], [todo("S-1", "j1", 5)]);
    const p = planSprint(s, range, now);
    expect(p.members.map((m) => m.assigned)).toEqual([5, null]);
    expect(p.assigned).toBe(5);
    expect(loadFacts(p.members[1]!, true, "days")).toBe("Assigned unknown, team average 10");
  });
  it("shows tickets held by people not on the team apart from unassigned ones", () => {
    const s = snap(
      [member(1, "Ana"), member(2, "Bo")],
      [todo("S-1", "j1", 5), todo("S-2", null, 3), todo("S-3", "x9", 8)],
    );
    const p = planSprint(s, range, now);
    expect([p.assigned, p.others, p.unassigned]).toEqual([13, 8, 3]);
    expect(p.assigned + p.unassigned).toBe(16);
    expect(p.advice[0]!.detail).toContain("3 of them unassigned");
    expect(p.advice[0]!.detail).toContain("8 with other assignees");
  });
});

describe("overdue advice", () => {
  const walk = (key: string, steps: [string, string][]): Transition[] =>
    steps.map(([day, to]) => ({ issueKey: key, at: new Date(`${day}T12:00:00`).toISOString(), from: "x", to }));
  const stalled = (key: string, status: string, steps: [string, string][]) => {
    const s = snap([member(1, "Ana")], [issue(key, { status, statusCategory: "doing", sprintId: 7 })]);
    s.transitions.push(...walk(key, steps));
    return s;
  };
  const alert = (s: Snapshot, key: string) =>
    planSprint(s, range, now).advice.find((x) => x.title === `${key} is taking longer than usual`);

  it("says a ticket in review is in review, not in progress", () => {
    const s = stalled("S-9", "In Review", [
      ["2026-02-02", "In Progress"],
      ["2026-02-05", "In Review"],
    ]);
    const detail = alert(s, "S-9")!.detail;
    expect(detail).toContain("it is now in review");
    expect(detail).not.toContain("in progress");
  });
  it("keeps the in progress wording for a ticket still in development", () => {
    const s = stalled("S-9", "In Progress", [["2026-02-02", "In Progress"]]);
    expect(alert(s, "S-9")!.detail).toContain("has had it in progress for");
  });
  it("names the other overdue tickets in one neutral sentence", () => {
    const s = stalled("S-9", "In Review", [
      ["2026-02-02", "In Progress"],
      ["2026-02-05", "In Review"],
    ]);
    s.issues.push(issue("S-10", { status: "In Progress", statusCategory: "doing", sprintId: 7 }));
    s.transitions.push(...walk("S-10", [["2026-02-02", "In Progress"]]));
    expect(alert(s, "S-9")!.detail.endsWith(" 1 more ticket is also past the usual time: S-10.")).toBe(true);
  });
  it("names two other overdue tickets, the one further past its usual time first", () => {
    const s = stalled("S-9", "In Progress", [["2026-02-02", "In Progress"]]);
    s.issues.push(issue("S-10", { status: "In Progress", statusCategory: "doing", sprintId: 7 }));
    s.transitions.push(...walk("S-10", [["2026-02-09", "In Progress"]]));
    s.issues.push(issue("S-11", { status: "In Progress", statusCategory: "doing", sprintId: 7 }));
    s.transitions.push(...walk("S-11", [["2026-02-04", "In Progress"]]));
    expect(alert(s, "S-9")!.detail.endsWith(" 2 more tickets are also past the usual time: S-11 and S-10.")).toBe(true);
  });
  it("names every other overdue ticket, with no cap and no 'and others'", () => {
    const s = stalled("S-9", "In Progress", [["2026-02-02", "In Progress"]]);
    for (let i = 10; i <= 15; i++) {
      s.issues.push(issue(`S-${i}`, { status: "In Progress", statusCategory: "doing", sprintId: 7 }));
      s.transitions.push(...walk(`S-${i}`, [["2026-02-02", "In Progress"]]));
    }
    const detail = alert(s, "S-9")!.detail;
    const tail = detail.slice(detail.indexOf("also past the usual time: ") + "also past the usual time: ".length);
    expect(detail).toContain("6 more tickets are also past the usual time: ");
    for (let i = 10; i <= 15; i++) expect(tail).toContain(`S-${i}`);
    expect(tail).not.toContain("S-9");
    expect(detail).not.toContain("and others");
  });
  it("ends with the question when no other ticket is overdue", () => {
    const s = stalled("S-9", "In Progress", [["2026-02-02", "In Progress"]]);
    const detail = alert(s, "S-9")!.detail;
    expect(detail).not.toContain("more ticket");
    expect(detail.endsWith("Ask what is blocking it.")).toBe(true);
  });
});

describe("loadWords", () => {
  const range = { low: 17, likely: 20, high: 22 };
  it.each([
    [23, "S has about 3 estimated days too many", "warn", "Sprint load is 1 estimated day above the team's range"],
    [22, "S is full", "good", "Sprint load is above the usual figure, still within the range"],
    [21, "S is full", "good", "Sprint load is above the usual figure, still within the range"],
    [20, "S is full", "good", "Sprint load matches the usual figure"],
    [
      19,
      "S has room for about 1 estimated day",
      "good",
      "Sprint load is below the usual figure, still within the range",
    ],
    [
      17,
      "S has room for about 3 estimated days",
      "good",
      "Sprint load is below the usual figure, still within the range",
    ],
    [16, "S has room for about 4 estimated days", "info", "Sprint has room for about 4 estimated days"],
  ])("load %i reads as %s", (load, verdict, tone, title) => {
    expect(loadWords("S", load, range, "days")).toEqual({ verdict, tone, title });
  });
});
