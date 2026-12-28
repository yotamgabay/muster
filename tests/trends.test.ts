import { expect, it } from "vitest";
import { addDays, dayRange, fromDay } from "@/lib/dates";
import { issueFlows } from "@/lib/metrics";
import { change, type TrendPoint, trend } from "@/lib/trends";
import type { Snapshot } from "@/lib/types";

/** Sunday 1 March 2026, so every four-week window holds exactly 20 working days. */
const TODAY = "2026-03-01";
const now = new Date(2026, 2, 1, 12);
const at = (day: string) => {
  const d = fromDay(day);
  d.setHours(12);
  return d.toISOString();
};

/** One task per entry: finished on `day` after `length` calendar days. */
function snap(tasks: { day: string; points: number; length: number }[], over: Partial<Snapshot> = {}): Snapshot {
  const issues = tasks.map((t, i) => ({
    key: `A-${i}`,
    summary: "",
    type: "Story",
    status: "Done",
    statusCategory: "done" as const,
    assigneeId: "j1",
    points: null,
    estimate: t.points,
    createdAt: at(t.day),
    resolvedAt: null,
    sprintId: null,
    url: "",
  }));
  return {
    members: [
      { id: 1, name: "Ana", role: "", groupName: "", focus: 100, jiraAccountId: "j1", githubLogin: null, active: true },
    ],
    presence: [{ memberId: 1, day: "2025-11-03", status: "office" }],
    holidays: [],
    pulls: [],
    sprints: [],
    issues,
    transitions: tasks.flatMap((t, i) => [
      { issueKey: `A-${i}`, at: at(addDays(t.day, -t.length)), from: "To Do", to: "In Progress" },
      { issueKey: `A-${i}`, at: at(t.day), from: "In Progress", to: "Done" },
    ]),
    settings: {
      workWeek: [1, 2, 3, 4, 5],
      devStatuses: ["In Progress"],
      reviewStatuses: [],
      doneStatuses: ["Done"],
      blockedStatuses: ["Blocked"],
      historyDays: 60,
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
    ...over,
  };
}
const run = (s: Snapshot, id?: number) => trend(s, issueFlows(s, now), now, id);

it("gives one reading a week, only where four full weeks of history exist", () => {
  const days = run(snap([])).map((p) => p.day);
  expect(days).toEqual(["2026-02-01", "2026-02-08", "2026-02-15", "2026-02-22", TODAY]);
});

it("measures pace per working week and the median task", () => {
  const latest = run(
    snap([
      { day: "2026-02-19", points: 5, length: 1 },
      { day: "2026-02-26", points: 3, length: 3 },
    ]),
  ).at(-1);
  expect(latest?.pace).toBeCloseTo((8 / 20) * 5);
  expect(latest?.task).toBeCloseTo(2);
  expect(latest?.review).toBeNull();
});

it("leaves people with no Jira account out of team pace, and gives them no pace", () => {
  const ben = {
    id: 2,
    name: "Ben",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  };
  const s = snap(
    [
      { day: "2026-02-19", points: 5, length: 1 },
      { day: "2026-02-26", points: 3, length: 3 },
    ],
    {
      members: [...snap([]).members, ben],
      presence: [
        { memberId: 1, day: "2025-11-03", status: "office" },
        { memberId: 2, day: "2025-11-03", status: "office" },
      ],
    },
  );
  expect(run(s).at(-1)?.pace).toBeCloseTo((8 / 20) * 5);
  expect(run(s, 2).map((p) => p.pace)).toEqual([null, null, null, null, null]);
});

it("does not count days off against someone, and gives no pace when they were hardly there", () => {
  const off = (from: string, to: string) =>
    dayRange(from, to).map((day) => ({ memberId: 1, day, status: "vacation" as const }));
  const tasks = [{ day: "2026-02-05", points: 4, length: 1 }];
  const half = run(
    snap(tasks, { presence: [{ memberId: 1, day: "2025-11-03", status: "office" }, ...off("2026-02-16", TODAY)] }),
  );
  expect(half.at(-1)?.pace).toBeCloseTo((4 / 10) * 5);
  const gone = run(
    snap(tasks, { presence: [{ memberId: 1, day: "2025-11-03", status: "office" }, ...off("2026-02-04", TODAY)] }),
  );
  expect(gone.at(-1)?.pace).toBeNull();
});

it("needs two finished tasks before it reports a time", () => {
  expect(run(snap([{ day: "2026-02-26", points: 3, length: 1 }])).at(-1)?.task).toBeNull();
});

it("compares with four weeks earlier and calls small moves steady", () => {
  const points = (values: (number | null)[]): TrendPoint[] =>
    values.map((task) => ({ day: TODAY, pace: null, review: null, task, linked: false }));
  expect(change(points([4, 0, 0, 0, 3]), "task")).toEqual({ now: 3, before: 4, direction: "down" });
  expect(change(points([4, 0, 0, 0, 4.2]), "task")?.direction).toBe("steady");
  expect(change(points([null, 0, 0, 0, 3]), "task")?.direction).toBe("unknown");
  expect(change(points([3]), "task")?.direction).toBe("unknown");
  expect(change(points([4, null]), "task")).toBeNull();
});

it("reads only the days the last Jira sync covered", () => {
  const tasks = [
    { day: "2026-02-05", points: 4, length: 1 },
    { day: "2026-02-19", points: 3, length: 2 },
  ];
  const short = snap(tasks, { settings: { ...snap([]).settings, historyDays: 30 } });
  const widened = snap(tasks, { settings: { ...snap([]).settings, historyDays: 90, jiraSyncedDays: 30 } });
  expect(run(widened)).toEqual(run(short));
});
