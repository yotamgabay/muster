import { describe, expect, it } from "vitest";
import { findTickets, ticketLinks } from "@/lib/tickets";
import type { DirectoryUser, Issue, Member, Settings } from "@/lib/types";

const settings: Settings = {
  workWeek: [1, 2, 3, 4, 5],
  devStatuses: ["In Progress"],
  reviewStatuses: ["In Review"],
  doneStatuses: ["Done", "Closed"],
  blockedStatuses: ["Blocked"],
  historyDays: 90,
  jiraSite: "acme.atlassian.net",
  jiraEmail: "",
  jiraProjects: ["ORB"],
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
};

const members: Member[] = [
  {
    id: 1,
    name: "Dana Cohen",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "acc-dana",
    githubLogin: null,
    active: true,
  },
  {
    id: 2,
    name: "Omer Levi",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: "acc-omer",
    githubLogin: null,
    active: false,
  },
];

const directory: DirectoryUser[] = [
  { source: "jira", id: "acc-noa", name: "Noa Brown" },
  { source: "github", id: "acc-gh", name: "Github Only" },
];

function issue(over: Partial<Issue> & { key: string }): Issue {
  return {
    summary: `Title of ${over.key}`,
    type: "Task",
    status: "In Progress",
    statusCategory: "doing",
    assigneeId: null,
    points: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    resolvedAt: null,
    sprintId: null,
    url: `https://acme.atlassian.net/browse/${over.key}`,
    ...over,
  };
}

const run = (issues: Issue[]) => findTickets(issues, settings, members, directory);

describe("findTickets", () => {
  it("keeps finished issues too, and marks them done by category or by a done status in any case", () => {
    const out = run([
      issue({ key: "ORB-1", statusCategory: "done", status: "Finished" }),
      issue({ key: "ORB-2", statusCategory: "doing", status: " closed " }),
      issue({ key: "ORB-3", statusCategory: "todo", status: "To Do" }),
      issue({ key: "ORB-4", statusCategory: "doing", status: "In Progress" }),
    ]);
    expect(out.map((t) => [t.key, t.done])).toEqual([
      ["ORB-1", true],
      ["ORB-2", true],
      ["ORB-3", false],
      ["ORB-4", false],
    ]);
  });

  it("resolves the owner: member, Jira directory, unknown and unassigned", () => {
    const out = run([
      issue({ key: "ORB-1", assigneeId: "acc-dana" }),
      issue({ key: "ORB-2", assigneeId: "acc-omer" }),
      issue({ key: "ORB-3", assigneeId: "acc-noa" }),
      issue({ key: "ORB-4", assigneeId: "acc-gh" }),
      issue({ key: "ORB-5", assigneeId: "acc-gone" }),
      issue({ key: "ORB-6", assigneeId: null }),
    ]);
    const owner = (key: string) => out.find((t) => t.key === key)?.owner;
    expect(owner("ORB-1")).toBe("Dana Cohen");
    expect(owner("ORB-2")).toBe("Omer Levi");
    expect(owner("ORB-3")).toBe("Noa Brown");
    expect(owner("ORB-4")).toBe("Unknown assignee");
    expect(owner("ORB-5")).toBe("Unknown assignee");
    expect(owner("ORB-6")).toBe("Unassigned");
  });

  it("tells members with the same name apart in the owner, as the palette people rows do", () => {
    const namesakes: Member[] = [
      {
        id: 1,
        name: "Dana Cohen",
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: "acc-dana-1",
        githubLogin: null,
        active: true,
      },
      {
        id: 2,
        name: "Dana Cohen",
        role: "",
        groupName: "",
        focus: 100,
        jiraAccountId: "acc-dana-2",
        githubLogin: null,
        active: true,
      },
    ];
    const out = findTickets(
      [issue({ key: "ORB-1", assigneeId: "acc-dana-1" }), issue({ key: "ORB-2", assigneeId: "acc-dana-2" })],
      settings,
      namesakes,
      directory,
    );
    expect(out.map((t) => [t.key, t.owner])).toEqual([
      ["ORB-1", "Dana Cohen (1)"],
      ["ORB-2", "Dana Cohen (2)"],
    ]);
  });

  it("keeps only issues whose url starts with https://", () => {
    const out = run([
      issue({ key: "ORB-1", url: "http://acme.atlassian.net/browse/ORB-1" }),
      issue({ key: "ORB-2", url: "" }),
      issue({ key: "ORB-3" }),
    ]);
    expect(out.map((t) => t.key)).toEqual(["ORB-3"]);
  });

  it("maps the six fields, with a null summary as an empty title", () => {
    const [t] = run([issue({ key: "ORB-7", summary: null as unknown as string, assigneeId: "acc-dana" })]);
    expect(t).toEqual({
      key: "ORB-7",
      title: "",
      owner: "Dana Cohen",
      status: "In Progress",
      url: "https://acme.atlassian.net/browse/ORB-7",
      done: false,
    });
  });

  it("links each key to its https url, upper-cased, finished ones included", () => {
    const links = ticketLinks([
      issue({ key: "orb-7" }),
      issue({ key: "ORB-8", statusCategory: "done", status: "Done" }),
      issue({ key: "ORB-9", url: "http://acme.atlassian.net/browse/ORB-9" }),
      issue({ key: "ORB-10", url: "" }),
    ]);
    expect(links).toEqual({
      "ORB-7": "https://acme.atlassian.net/browse/orb-7",
      "ORB-8": "https://acme.atlassian.net/browse/ORB-8",
    });
  });

  it("sorts by key with numbers compared as numbers", () => {
    const out = run([
      issue({ key: "ORB-520" }),
      issue({ key: "ORB-9" }),
      issue({ key: "ORB-52" }),
      issue({ key: "ORB-10" }),
    ]);
    expect(out.map((t) => t.key)).toEqual(["ORB-9", "ORB-10", "ORB-52", "ORB-520"]);
  });

  it("returns an empty list with no issues", () => {
    expect(run([])).toEqual([]);
  });

  it("keeps sample tickets linked to the sample dialog, and still drops empty or other links", () => {
    const out = run([
      issue({ key: "ORB-1", url: "#sample-data" }),
      issue({ key: "ORB-2", url: "" }),
      issue({ key: "ORB-3", url: "http://acme.atlassian.net/browse/ORB-3" }),
    ]);
    expect(out.map((t) => [t.key, t.url])).toEqual([["ORB-1", "#sample-data"]]);
  });

  it("links a sample key to the sample dialog, and still drops empty or other links", () => {
    const links = ticketLinks([
      issue({ key: "orb-1", url: "#sample-data" }),
      issue({ key: "ORB-2", url: "" }),
      issue({ key: "ORB-3", url: "javascript:alert(1)" }),
    ]);
    expect(links).toEqual({ "ORB-1": "#sample-data" });
  });
});
