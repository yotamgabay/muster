import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Gate, mayListen, supported } from "@/lib/knowledge/gate";
import { judge, termsFrom } from "@/lib/knowledge/match";
import { Passage } from "@/worker/listen";

const dir = mkdtempSync(join(tmpdir(), "troop-knowledge-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/knowledge/store");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/knowledge/store");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("mayListen", () => {
  const open: Gate = {
    on: true,
    paused: false,
    charging: true,
    idle: false,
    screen: "unlocked",
    recording: false,
    overlay: true,
    demo: false,
  };

  it("is true only when every condition holds", () => {
    expect(mayListen(open)).toBe(true);
  });

  it("is false when any single condition fails", () => {
    const failing: Partial<Gate>[] = [
      { on: false },
      { paused: true },
      { charging: false },
      { idle: true },
      { screen: "locked" },
      { recording: true },
      { overlay: false },
      { demo: true },
    ];
    for (const change of failing) expect(mayListen({ ...open, ...change })).toBe(false);
  });

  it("needs all three browser features", () => {
    expect(supported({ documentPictureInPicture: {}, IdleDetector: class {} }, { getBattery: () => {} })).toBe(true);
    expect(supported({ IdleDetector: class {} }, { getBattery: () => {} })).toBe(false);
    expect(supported({ documentPictureInPicture: {}, IdleDetector: class {} }, {})).toBe(false);
    // getBattery sits on the navigator, not the window: on the window alone it does not count.
    expect(supported({ documentPictureInPicture: {}, IdleDetector: class {}, getBattery: () => {} }, {})).toBe(false);
    expect(supported({}, {})).toBe(false);
  });
});

describe("judge", () => {
  const terms = termsFrom(
    [
      { id: 1, heard: "jiro", word: "Jira" },
      { id: 2, heard: "", word: "צוות" },
    ],
    ["OPS"],
    ["acme/billing"],
  );

  it("keeps a passage that names a term and says why", () => {
    expect(judge("We decided to move billing to Friday because the release is Friday", terms)).toEqual({
      topic: "billing",
    });
  });

  it("matches a team word through a Hebrew prefix", () => {
    expect(judge("החלטנו שהצוות ישתמש בשיטה החדשה כי זה מהיר", terms)).toEqual({ topic: "צוות" });
  });

  it("does not match a term inside another word", () => {
    expect(judge("We decided because tejira is slow", [{ match: "jira", topic: "Jira" }])).toBeNull();
    expect(judge("We decided because jira is slow", [{ match: "jira", topic: "Jira" }])).toEqual({ topic: "Jira" });
  });

  it("drops a term with no decision or reason, and a decision with no term", () => {
    expect(judge("Jira is down today", terms)).toBeNull();
    expect(judge("We decided to ship on Friday", terms)).toBeNull();
  });

  it("drops a passage about pay, health, leave, performance or dismissal", () => {
    expect(judge("We decided because Dana's salary is too low, and jira", terms)).toBeNull();
    expect(judge("החלטנו כי המשכורת של הצוות נמוכה", terms)).toBeNull();
  });

  it.each([
    "salaries",
    "salaried",
    "vacations",
    "sickness",
    "sickdays",
    "sickleave",
    "performances",
    "fire",
    "firing",
    "firings",
    "dismissed",
    "dismissals",
  ])("drops the form %s", (w) => {
    expect(judge(`We decided because of ${w}, see jira`, terms)).toBeNull();
  });

  it.each([
    "משכורות",
    "משכורתי",
    "שכרו",
    "מחלות",
    "בריאותו",
    "חופשות",
    "חופשת",
    "ביצועי",
    "פיטרו",
    "לפטר",
    "פוטרה",
    "פוטרתי",
    "יפוטר",
    "פיטורו",
    "ושפיטרו",
    "מפוטרים",
    "יפוטרו",
    "תפטר",
    "שכרי",
  ])("drops the Hebrew form %s", (w) => {
    expect(judge(`החלטנו כי ${w} בצוות`, terms)).toBeNull();
  });

  it("counts Hebrew כי as a reason only as a word of its own", () => {
    expect(judge("הצוות ישתמש בשיטה הזאת כי זה מהיר", terms)).toEqual({ topic: "צוות" });
    expect(judge("הצוות הכי טוב", terms)).toBeNull();
  });

  it("keeps a ticket key on its own, and nothing with no terms at all", () => {
    expect(judge("We decided to close ABC-12 because it is done", [])).toEqual({ topic: "ABC-12" });
    expect(judge("We decided because it is simpler", [])).toBeNull();
  });
});

describe("Passage", () => {
  const collect = () => {
    const out: string[] = [];
    return { out, passage: new Passage((text) => out.push(text)) };
  };

  it("joins talk with a gap under 10 seconds into one passage", () => {
    const { out, passage } = collect();
    passage.add({ start: 0, end: 2, text: "a" });
    passage.add({ start: 5, end: 7, text: "b" });
    passage.flush();
    expect(out).toEqual(["a b"]);
  });

  it("starts a new passage after a gap of 10 seconds", () => {
    const { out, passage } = collect();
    passage.add({ start: 0, end: 2, text: "a" });
    passage.add({ start: 12, end: 13, text: "b" });
    passage.flush();
    expect(out).toEqual(["a", "b"]);
  });

  it("ends a passage once it is longer than 60 seconds", () => {
    const { out, passage } = collect();
    for (let i = 0; i < 20; i++) passage.add({ start: i * 4, end: i * 4 + 2, text: `p${i}` });
    passage.flush();
    expect(out).toHaveLength(2);
    expect(out[0]?.split(" ")).toHaveLength(15);
    expect(out[1]?.split(" ")).toHaveLength(5);
  });

  it("cuts a passage at 2000 characters", () => {
    const { out, passage } = collect();
    passage.add({ start: 0, end: 1, text: "x".repeat(1500) });
    passage.add({ start: 1.5, end: 2.5, text: "y".repeat(1500) });
    passage.flush();
    expect(out.map((t) => t.length)).toEqual([1500, 1500]);
  });

  it("ends a passage once the quiet has lasted 10 seconds", () => {
    const { out, passage } = collect();
    passage.add({ start: 0, end: 2, text: "a" });
    passage.quiet(5);
    expect(out).toEqual([]);
    passage.quiet(12);
    expect(out).toEqual(["a"]);
  });
});

describe("the notes store", () => {
  it("lists notes newest first, deletes one, and deletes those made since a time", () => {
    const now = Date.now();
    store.addNote("billing", "old text", now - 600_000);
    store.addNote("Jira", "recent text", now - 30_000);
    store.addNote("ABC-12", "just now", now);
    expect(store.listNotes().map((n) => n.text)).toEqual(["just now", "recent text", "old text"]);

    const id = store.addNote("OPS", "to delete", now - 1_000);
    expect(store.deleteNote(id)).toBe(true);
    expect(store.deleteNote(id)).toBe(false);

    expect(store.deleteSince(now - 120_000)).toBe(2);
    expect(store.listNotes().map((n) => n.text)).toEqual(["old text"]);
  });
});
