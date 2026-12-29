import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { toDay } from "@/lib/dates";
import type { Snapshot } from "@/lib/types";

const dir = mkdtempSync(join(tmpdir(), "muster-"));
let s: Snapshot;
beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  s = (await import("@/lib/db")).loadSnapshot();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("plans the sample team's next sprint with a usable range for everyone", async () => {
  const { planSprint } = await import("@/lib/planner");
  const next = s.sprints.find((x) => x.state === "future")!;
  const plan = planSprint(s, {
    start: toDay(new Date(next.startAt!)),
    end: toDay(new Date(next.endAt!)),
    sprintId: next.id,
  });
  for (const m of plan.members) {
    expect(m.basis).toBe("own");
    expect(m.low).toBeGreaterThan(0); // long tasks must not make the low estimate read as zero
    expect(m.low).toBeLessThanOrEqual(m.likely);
    expect(m.likely).toBeLessThanOrEqual(m.high);
  }
});

it("has a blocked task in the running sprint that Today shows first", async () => {
  const { workItems } = await import("@/lib/brief");
  const active = s.sprints.find((x) => x.state === "active")!;
  const blocked = s.issues.find((x) => x.status === "Blocked" && x.sprintId === active.id);
  expect(blocked).toBeDefined();
  expect(workItems(s)[0]!.title.startsWith(blocked!.key)).toBe(true);
});

it("keeps sample data out of the live database", async () => {
  const { db, listMembers, setMode } = await import("@/lib/db");
  setMode("live");
  expect(listMembers()).toEqual([]);
  setMode("demo");
  expect(listMembers()).toHaveLength(6);
  expect(db("live")).not.toBe(db("demo"));
});

it("replaces synced Jira data, so nothing survives a change of project", async () => {
  const { loadSnapshot, saveJira, setMode } = await import("@/lib/db");
  setMode("live");
  const issue = { ...s.issues[0]!, sprintId: null };
  const sync = (key: string) =>
    saveJira({
      issues: [{ ...issue, key }],
      transitions: [{ issueKey: key, at: "2026-01-05T10:00:00.000Z", from: "To Do", to: "Done" }],
      sprints: [],
      users: [],
    });
  sync("OLD-1");
  sync("NEW-1");
  const after = loadSnapshot();
  expect(after.issues.map((i) => i.key)).toEqual(["NEW-1"]);
  expect(after.transitions.map((t) => t.issueKey)).toEqual(["NEW-1"]);
  setMode("demo");
});

it("links every sample ticket and pull request to the sample dialog, whatever is stored", async () => {
  const { db, listIssues } = await import("@/lib/db");
  const stored = db("demo")
    .prepare("SELECT url FROM issue")
    .all()
    .map((r) => r.url);
  expect(stored.some((u) => typeof u === "string" && u.startsWith("https://"))).toBe(true);
  expect(s.issues.length).toBeGreaterThan(0);
  expect(s.pulls.length).toBeGreaterThan(0);
  for (const i of listIssues()) expect(i.url).toBe("#sample-data");
  for (const i of s.issues) expect(i.url).toBe("#sample-data");
  for (const p of s.pulls) expect(p.url).toBe("#sample-data");
});

it("returns stored links unchanged on live data", async () => {
  const { loadSnapshot, saveGithub, saveJira, saveSettings, setMode } = await import("@/lib/db");
  setMode("live");
  saveSettings({ githubRepos: ["acme/app"] });
  const url = "https://acme.atlassian.net/browse/LIVE-1";
  saveJira({
    issues: [{ ...s.issues[0]!, key: "LIVE-1", sprintId: null, url }],
    transitions: [],
    sprints: [],
    users: [],
  });
  saveGithub({ pulls: [{ ...s.pulls[0]!, id: "live-1", url: "https://github.com/acme/app/pull/1" }], users: [] });
  const live = loadSnapshot();
  expect(live.issues.map((i) => i.url)).toEqual([url]);
  expect(live.pulls.map((p) => p.url)).toEqual(["https://github.com/acme/app/pull/1"]);
  setMode("demo");
});
