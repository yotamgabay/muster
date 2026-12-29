import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { assigneeOf, bucketOf, isMe } from "@/lib/meetings/mine";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "troop-mine-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let summary: typeof import("@/lib/meetings/summary");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  summary = await import("@/lib/meetings/summary");
  db.setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  // Each test starts with no meetings and no lead, so one test's tasks never show in another's buckets.
  db.db().exec("DELETE FROM meeting");
  db.saveSettings({ me: null });
});

const ME = { memberId: null, name: "Dana" };

/** A meeting with one task per owner case: the lead's, someone else's, and nobody's. */
function meetingWithTasks() {
  const id = store.addMeeting(
    { title: "Sprint review", day: "2026-12-28", kind: "retro" },
    { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }], seconds: 10 },
  );
  store.addPoint(id, "todo", "Mine task", null, null, { name: "Dana" });
  store.addPoint(id, "todo", "Their task", null, null, { name: "Omer" });
  store.addPoint(id, "todo", "Nobody task", null, null, null);
  return id;
}
const bucketsByText = () => new Map(store.openTodos().map((p) => [p.text, p.bucket] as const));

describe("ownership rules (pure)", () => {
  it("a suggested voice names nobody, even one that suggests the lead", () => {
    const p = { memberId: null, owner: "" };
    const suggestedMe = { memberId: null, name: "Dana", suggested: true };
    expect(assigneeOf(p, suggestedMe)).toBeNull();
    expect(bucketOf(p, assigneeOf(p, suggestedMe), ME)).toBe("unassigned");
  });

  it("a confirmed voice names its person", () => {
    const p = { memberId: null, owner: "" };
    expect(assigneeOf(p, { memberId: null, name: "Dana", suggested: false })).toEqual({ memberId: null, name: "Dana" });
  });

  it("names match ignoring case and spacing, and nothing is the lead until set", () => {
    expect(isMe({ memberId: null, name: "  dana " }, ME)).toBe(true);
    expect(isMe({ memberId: null, name: "Dana" }, null)).toBe(false);
  });

  it("a task that names a member is matched by member id only", () => {
    expect(isMe({ memberId: 7, name: "Dana" }, { memberId: null, name: "Dana" })).toBe(false);
    expect(isMe({ memberId: 7, name: "Dana" }, { memberId: 7, name: "Old name" })).toBe(true);
  });
});

describe("the lead's tasks", () => {
  it("with the lead set, only their own tasks are mine; others and unnamed ones are separate", () => {
    db.saveSettings({ me: ME });
    meetingWithTasks();
    const b = bucketsByText();
    expect(b.get("Mine task")).toBe("mine");
    expect(b.get("Their task")).toBe("others");
    expect(b.get("Nobody task")).toBe("unassigned");
  });

  it("with the lead unset, nothing is mine unless claimed", () => {
    meetingWithTasks();
    expect([...bucketsByText().values()]).not.toContain("mine");
  });

  it("claiming moves any task to mine; giving one back moves it out", () => {
    db.saveSettings({ me: ME });
    meetingWithTasks();
    const id = (text: string) => store.openTodos().find((p) => p.text === text)?.id ?? -1;
    expect(store.claimPoint(id("Nobody task"), true)).toBe(true);
    expect(bucketsByText().get("Nobody task")).toBe("mine");
    expect(store.claimPoint(id("Mine task"), false)).toBe(true);
    expect(bucketsByText().get("Mine task")).toBe("unassigned");
    expect(store.claimPoint(id("Their task"), true)).toBe(true);
    expect(bucketsByText().get("Their task")).toBe("mine");
  });

  it("saving the lead's name keeps the typed name; blank clears it", async () => {
    expect(await actions.saveMe("Dana", "live")).toMatchObject({ ok: true });
    expect(db.getSettings().me?.name).toBe("Dana");
    expect(await actions.saveMe("", "live")).toMatchObject({ ok: true });
    expect(db.getSettings().me ?? null).toBeNull();
  });

  it("a summary written again keeps a claimed task once, without a duplicate", () => {
    const id = store.addMeeting(
      { title: "Planning", day: "2026-12-29", kind: "planning" },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Hello" }], seconds: 10 },
    );
    const points = [{ kind: "todo" as const, text: "Ship the release", voiceId: null, line: null }];
    store.finishJob("live", id, { summary: "One", missed: 0, points });
    const first = store.listPoints(id).find((p) => p.text === "Ship the release");
    expect(first).toBeDefined();
    store.claimPoint(first?.id ?? -1, true);
    store.finishJob("live", id, { summary: "Two", missed: 0, points });
    expect(store.listPoints(id).filter((p) => p.text === "Ship the release")).toHaveLength(1);
    expect(store.listPoints(id).find((p) => p.text === "Ship the release")?.mine).toBe(true);
  });
});

describe("the summary names a task's owner only when the meeting says who", () => {
  const people = [
    { memberId: 3, name: "Dana Levi" },
    { memberId: 4, name: "Omer Cohen" },
    { memberId: 5, name: "Omer Ben" },
  ];
  const said = "dana levi will fix the build. omer cohen said so.";

  it("a unique first name of a team member is that member", () => {
    expect(summary.namedOwner("Dana", people, said)).toEqual({ memberId: 3, owner: "Dana Levi" });
  });

  it("several people with one first name name nobody", () => {
    expect(summary.namedOwner("Omer", people, said)).toBeNull();
  });

  it("a name said in the meeting but known to nobody is kept as typed", () => {
    expect(summary.namedOwner("Rami", people, "rami will do it")).toEqual({ memberId: null, owner: "Rami" });
  });

  it("an invented name, a generic word or a speaker number stores no owner", () => {
    expect(summary.namedOwner("Rami", people, "nothing said here")).toBeNull();
    expect(summary.namedOwner("we", people, "we will do it")).toBeNull();
    expect(summary.namedOwner("Speaker 2", people, "speaker 2 will do it")).toBeNull();
    expect(summary.namedOwner("", people, said)).toBeNull();
  });
});
