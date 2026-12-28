import { describe, expect, it } from "vitest";
import { addDays, fromDay } from "@/lib/dates";
import { planSprint } from "@/lib/planner";
import type { Issue, Member, Snapshot, Transition } from "@/lib/types";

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
  });
  it("counts unassigned work and tickets with no estimate", () => {
    const s = snap(
      [member(1, "Ana"), member(2, "Bo")],
      [todo("S-1", "j1", 21), todo("S-2", null, 3), todo("S-3", "j2", null)],
    );
    const p = planSprint(s, range, now);
    expect([p.assigned, p.unassigned]).toEqual([21, 3]);
    expect(JSON.stringify(p)).not.toContain("\u2014");
  });
  it("sums the sprint load, even when one person is over their usual", () => {
    const s = snap([member(1, "Ana"), member(2, "Bo")], [todo("S-1", "j1", 14), todo("S-2", "j2", 6)]);
    const p = planSprint(s, range, now);
    expect(p.members[0]!.assigned).toBeGreaterThan(p.members[0]!.high);
    expect(p.assigned).toBe(20);
  });
  it("sprint load above the usual figure but within the range still sums", () => {
    const s = snap([member(1, "Ana"), member(2, "Bo")], [todo("S-1", "j1", 15), todo("S-2", "j2", 6)]);
    const p = planSprint(s, range, now);
    expect(p.assigned).toBe(21);
  });
  it("reduces capacity for days off", () => {
    const s = snap([member(1, "Ana")]);
    s.presence = [2, 3, 4, 5].map((d) => ({ memberId: 1, day: `2026-03-0${d}`, status: "vacation" as const }));
    const p = planSprint(s, range, now);
    expect([p.members[0]!.workingDays, p.members[0]!.availableDays, p.members[0]!.likely]).toEqual([10, 6, 6]);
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
  it("does not know the assigned work of a person with no Jira account", () => {
    const s = snap([member(1, "Ana"), { ...member(2, "Bo"), jiraAccountId: null }], [todo("S-1", "j1", 5)]);
    const p = planSprint(s, range, now);
    expect(p.members.map((m) => m.assigned)).toEqual([5, null]);
    expect(p.assigned).toBe(5);
  });
  it("shows tickets held by people not on the team apart from unassigned ones", () => {
    const s = snap(
      [member(1, "Ana"), member(2, "Bo")],
      [todo("S-1", "j1", 5), todo("S-2", null, 3), todo("S-3", "x9", 8)],
    );
    const p = planSprint(s, range, now);
    expect([p.assigned, p.others, p.unassigned]).toEqual([13, 8, 3]);
    expect(p.assigned + p.unassigned).toBe(16);
  });
});
