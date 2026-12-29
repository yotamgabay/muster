import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "muster-actions-"));
let db: typeof import("@/lib/db");
let presence: typeof import("@/app/presence/actions");
let settings: typeof import("@/app/settings/actions");
let team: typeof import("@/app/team/actions");
let notes: typeof import("@/app/people/[id]/actions");
let ana: number;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  presence = await import("@/app/presence/actions");
  settings = await import("@/app/settings/actions");
  team = await import("@/app/team/actions");
  notes = await import("@/app/people/[id]/actions");
  db.setMode("live");
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: "ana",
    active: true,
  });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const form = (fields: Record<string, string>) => {
  const out = new FormData();
  for (const [k, v] of Object.entries(fields)) out.set(k, v);
  return out;
};
const marked = () =>
  db
    .loadSnapshot()
    .presence.map((p) => p.day)
    .sort();

describe("estimate field", () => {
  const issue = {
    key: "WEB-1",
    summary: "Thing",
    type: "Story",
    status: "To Do",
    statusCategory: "todo" as const,
    assigneeId: null,
    points: null,
    createdAt: "2026-01-05T10:00:00.000Z",
    resolvedAt: null,
    sprintId: null,
    url: "u",
    estimate: 2,
    estimateText: null,
  };

  it("refuses unknown fields and clears old estimates when the pick changes", async () => {
    db.saveJira({
      issues: [issue],
      transitions: [],
      sprints: [],
      users: [],
      fields: [{ id: "customfield_9", name: "Estimate" }],
    });
    expect((await settings.saveEstimateField("live", form({ field: "Nope" }))).ok).toBe(false);
    expect((await settings.saveEstimateField("demo", form({ field: "Estimate" }))).ok).toBe(false);
    expect(db.getSettings().estimateField ?? null).toBeNull();
    expect(db.loadSnapshot().issues[0]?.estimate).toBe(2);

    expect((await settings.saveEstimateField("live", form({ field: "Estimate" }))).ok).toBe(true);
    expect(db.getSettings().estimateField).toEqual({ id: "customfield_9", name: "Estimate" });
    expect(db.loadSnapshot().issues[0]?.estimate).toBeNull();
  });
});

describe("presence", () => {
  it("refuses unknown statuses, people, days and oversized requests without writing", async () => {
    const cell = { memberId: ana, day: "2026-01-05" };
    for (const result of [
      await presence.paint([cell], "asleep" as never, "live"),
      await presence.paint([{ ...cell, memberId: ana + 1 }], "office", "live"),
      await presence.paint([{ ...cell, day: "2026-02-30" }], "office", "live"),
      await presence.paint([], "office", "live"),
      await presence.paint(Array(401).fill(cell), "office", "live"),
      await presence.bookRange(ana, "2026-01-09", "2026-01-05", "sick", "live"),
      await presence.bookRange(ana, "2026-01-05", "9999-01-05", "sick", "live"),
    ])
      expect(result.ok).toBe(false);
    expect(marked()).toEqual([]);
  });

  it("books working days only and clears them again", async () => {
    db.setHoliday("2026-01-06", "Holiday");
    expect(await presence.bookRange(ana, "2026-01-05", "2026-01-11", "vacation", "live")).toEqual({
      ok: true,
      count: 4,
    });
    expect(marked()).toEqual(["2026-01-05", "2026-01-07", "2026-01-08", "2026-01-09"]);
    await presence.bookRange(ana, "2026-01-05", "2026-01-09", null, "live");
    expect(marked()).toEqual([]);
  });
});

describe("settings", () => {
  it("keeps one copy of a repository typed twice and drops nothing else", async () => {
    const result = await settings.saveGithubConnection(
      form({ host: "github.com", auth: "cli", repos: "Acme/Web\nacme/web\nacme/api" }),
    );
    expect(result.ok).toBe(true);
    expect(db.getSettings().githubRepos).toEqual(["acme/web", "acme/api"]);
  });

  it("never carries a saved token over to another host", async () => {
    await settings.saveGithubConnection(form({ host: "github.com", auth: "token", token: "ghp_12345678", repos: "" }));
    const moved = await settings.saveGithubConnection(form({ host: "github.acme.com", auth: "token", repos: "" }));
    expect(moved).toMatchObject({ ok: false, message: expect.stringMatching(/token again/) });
    expect(db.getSettings().githubHost).toBe("github.com");
  });

  it("refuses a status in two stages, names it and both stages, and saves nothing", async () => {
    const before = db.getSettings();
    const refused = (fields: Record<string, string>) => settings.saveStages("live", form(fields));

    const blockedTwice = { devStatuses: "Doing, Blocked", reviewStatuses: "Review", doneStatuses: "Done" };
    expect(await refused({ ...blockedTwice, blockedStatuses: "Blocked" })).toEqual({
      ok: false,
      message: "'Blocked' is listed under both In development and Blocked. A status can belong to one stage only.",
    });
    expect(await refused({ devStatuses: "Doing", reviewStatuses: "doing", doneStatuses: "Done" })).toEqual({
      ok: false,
      message: "'Doing' is listed under both In development and In review. A status can belong to one stage only.",
    });
    expect(db.getSettings()).toEqual(before);

    // Two repeats: the first one found in stage order, then typed order, is named.
    const twoRepeats = { devStatuses: "Doing, Blocked", reviewStatuses: "Doing", doneStatuses: "Done" };
    expect(await refused({ ...twoRepeats, blockedStatuses: "blocked" })).toEqual({
      ok: false,
      message: "'Doing' is listed under both In development and In review. A status can belong to one stage only.",
    });
    expect(db.getSettings()).toEqual(before);
  });

  it("keeps one spelling of a status typed twice in the same stage", async () => {
    const before = db.getSettings();
    const saved = await settings.saveStages(
      "live",
      form({ devStatuses: "Doing, doing", reviewStatuses: "Review", doneStatuses: "Done", blockedStatuses: "" }),
    );
    expect(saved).toEqual({ ok: true, message: "Workflow stages saved." });
    expect(db.getSettings().devStatuses).toEqual(["Doing"]);
    db.saveSettings({
      devStatuses: before.devStatuses,
      reviewStatuses: before.reviewStatuses,
      doneStatuses: before.doneStatuses,
      blockedStatuses: before.blockedStatuses,
    });
  });

  it("starts on the fast words model, saves either choice, and keeps the old one when refused", async () => {
    expect(db.DEFAULT_SETTINGS.wordsModel).toBe("fast");
    expect(await settings.saveWordsModel("live", "accurate")).toEqual({ ok: true, message: "Saved." });
    expect(db.getSettings().wordsModel).toBe("accurate");
    expect((await settings.saveWordsModel("live", "turbo")).ok).toBe(false);
    expect((await settings.saveWordsModel("live", undefined)).ok).toBe(false);
    expect(db.getSettings().wordsModel).toBe("accurate");
    await settings.saveWordsModel("live", "fast");
    expect(db.getSettings().wordsModel).toBe("fast");
  });

  it("keeps Hebrew holidays off by default, switches them on and off, and refuses a bad value", async () => {
    expect(db.getSettings().hebrewHolidays).toBe(false);
    expect((await settings.saveHebrewHolidays("live", form({ hebrewHolidays: "yes" }))).ok).toBe(false);
    expect((await settings.saveHebrewHolidays("live", "on" as never)).ok).toBe(false);
    expect(db.getSettings().hebrewHolidays).toBe(false);

    expect(await settings.saveHebrewHolidays("live", form({ hebrewHolidays: "on" }))).toEqual({
      ok: true,
      message: "Hebrew holidays saved.",
    });
    expect(db.getSettings().hebrewHolidays).toBe(true);
    await settings.saveHistory("live", form({ historyDays: "90" }));
    expect(db.getSettings().hebrewHolidays).toBe(true);

    // An unticked box sends no field at all.
    expect((await settings.saveHebrewHolidays("live", form({}))).ok).toBe(true);
    expect(db.getSettings().hebrewHolidays).toBe(false);
  });

  it("counts Hebrew days off as holidays, leaves label days working, and keeps a hand-added name", async () => {
    const { isWorkingDay } = await import("@/lib/metrics");
    await settings.saveHebrewHolidays("live", form({ hebrewHolidays: "on" }));
    expect(isWorkingDay(db.loadSnapshot(), null, "2026-09-21")).toBe(false);
    expect(isWorkingDay(db.loadSnapshot(), null, "2027-03-23")).toBe(true);
    expect(db.loadSnapshot().holidays.some((h) => h.day === "2027-03-23")).toBe(false);
    expect(db.listHolidays().some((h) => h.day === "2026-09-21")).toBe(false);

    db.setHoliday("2026-09-21", "Office closed");
    expect(db.loadSnapshot().holidays.filter((h) => h.day === "2026-09-21")).toEqual([
      { day: "2026-09-21", name: "Office closed" },
    ]);
    db.setHoliday("2026-09-21", null);

    await settings.saveHebrewHolidays("live", form({}));
    expect(isWorkingDay(db.loadSnapshot(), null, "2026-09-21")).toBe(true);
  });

  it("does not record a sync that the sample team never started", async () => {
    const { syncJira } = await import("@/lib/sync");
    db.setMode("demo");
    expect((await syncJira()).ok).toBe(false);
    expect(db.lastSyncs()).toEqual([]);
    db.setMode("live");
  });
});

describe("team and notes", () => {
  it("validates a member and refuses a login already taken, whatever its case", async () => {
    const input = { name: "Bo", role: "", groupName: "", focus: 100, jiraAccountId: "", githubLogin: "ANA" };
    expect((await team.submitMember(input, "live")).ok).toBe(false);
    expect((await team.submitMember({ ...input, githubLogin: "", focus: 101 }, "live")).ok).toBe(false);
    expect((await team.submitMember({ ...input, githubLogin: "", name: " " }, "live")).ok).toBe(false);
    expect((await team.addFromJira(["nobody"], "live")).ok).toBe(false);
    expect(db.listMembers()).toHaveLength(1);
  });

  it("saves notes for people on the team only", async () => {
    expect((await notes.createNote(ana + 1, "hi", "live")).ok).toBe(false);
    expect((await notes.createNote(ana, "  ", "live")).ok).toBe(false);
    expect((await notes.createNote(ana, " hi ", "live")).ok).toBe(true);
    expect(db.listNotes(ana).map((n) => n.text)).toEqual(["hi"]);
  });

  it("saves a group trimmed, refuses one over 40 characters, clears it, and keeps it through deactivating", async () => {
    const add = { name: "Cy", role: "", focus: 100, jiraAccountId: "", githubLogin: "" };
    expect((await team.submitMember({ ...add, groupName: "  North   team " }, "live")).ok).toBe(true);
    const id = db.listMembers().find((m) => m.name === "Cy")?.id ?? 0;
    const groupOf = () => db.listMembers().find((m) => m.id === id)?.groupName;
    expect(groupOf()).toBe("North team");

    expect((await team.submitMember({ ...add, id, groupName: "x".repeat(41) }, "live")).ok).toBe(false);
    expect(groupOf()).toBe("North team");

    await team.setActive(id, false, "live");
    await team.setActive(id, true, "live");
    expect(groupOf()).toBe("North team");

    expect((await team.submitMember({ ...add, id, groupName: "" }, "live")).ok).toBe(true);
    expect(groupOf()).toBe("");
    await team.removeMember(id, "live");
  });

  it("never gives a deleted member's id to someone new, so an old page cannot reach them", async () => {
    const person = { role: "", groupName: "", focus: 100, jiraAccountId: null, githubLogin: null, active: true };
    const old = db.saveMember({ ...person, name: "Dee" });
    await team.removeMember(old, "live");
    const bo = db.saveMember({ ...person, name: "Bo" });
    expect(bo).not.toBe(old);

    const day = "2026-01-05";
    expect((await team.setActive(old, false, "live")).ok).toBe(false);
    const hijack = { ...person, id: old, name: "Hijack", jiraAccountId: "", githubLogin: "" };
    expect((await team.submitMember(hijack, "live")).ok).toBe(false);
    expect((await team.removeMember(old, "live")).ok).toBe(false);
    expect((await notes.createNote(old, "x", "live")).ok).toBe(false);
    expect((await presence.paint([{ memberId: old, day }], "office", "live")).ok).toBe(false);
    expect(db.listMembers().find((m) => m.id === bo)).toMatchObject({ name: "Bo", active: true });
    expect(db.listPresence(day, day)).toEqual([]);
    await team.removeMember(bo, "live");
  });

  it("never gives a deleted note's id to a new note, so an old page cannot tick or remove it", async () => {
    await notes.createNote(ana, "first", "live");
    const old = db.listNotes(ana).find((n) => n.text === "first")?.id ?? 0;
    await notes.removeNote(old, "live");
    await notes.createNote(ana, "second", "live");
    const next = db.listNotes(ana).find((n) => n.text === "second");
    expect(next?.id).not.toBe(old);

    expect((await notes.tickNote(old, true, "live")).ok).toBe(false);
    expect((await notes.removeNote(old, "live")).ok).toBe(false);
    expect(db.listNotes(ana).find((n) => n.text === "second")).toMatchObject({ done: false });
    await notes.removeNote(next?.id ?? 0, "live");
  });

  it("keeps the id of a note lost with its member out of reuse", async () => {
    const fay = db.saveMember({
      name: "Fay",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    await notes.createNote(fay, "newest", "live");
    const lost = db.listNotes(fay).find((n) => n.text === "newest")?.id ?? 0;
    await team.removeMember(fay, "live");

    await notes.createNote(ana, "after", "live");
    const after = db.listNotes(ana).find((n) => n.text === "after");
    expect(after?.id).not.toBe(lost);
    await notes.removeNote(after?.id ?? 0, "live");
  });
});

describe("what deleting a person removes", () => {
  it("counts each person's presence days, past and planned, and their notes, done ones too", async () => {
    const person = { role: "", groupName: "", focus: 100, jiraAccountId: null, githubLogin: null, active: true };
    const kim = db.saveMember({ ...person, name: "Kim" });
    const lee = db.saveMember({ ...person, name: "Lee" });
    db.setPresence(
      [
        { memberId: kim, day: "2026-01-05" },
        { memberId: kim, day: "2030-06-01" },
      ],
      "office",
    );
    db.addNote(kim, "2026-01-05", "one");
    db.addNote(kim, "2026-01-06", "two");
    db.setNoteDone(db.listNotes(kim).find((n) => n.text === "two")?.id ?? 0, true);

    const { storedByMember } = await import("@/app/team/manage/stored");
    const stored = storedByMember();
    expect(stored[kim]).toEqual({ presence: 2, notes: 2, voice: false });
    expect(stored[lee]).toEqual({ presence: 0, notes: 0, voice: false });
  });
});

describe("a page left open on the other data set", () => {
  it("refuses every change it asks for and leaves your own data as it was", async () => {
    await notes.createNote(ana, "mine", "live");
    const mine = db.listNotes(ana).find((n) => n.text === "mine")?.id ?? 0;
    const people = db.listMembers();
    const ourNotes = db.listNotes(ana);
    const marksBefore = marked();
    const day = "2026-01-12";
    const renamed = {
      id: ana,
      name: "Renamed",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: "",
      githubLogin: "ana",
    };
    const results = [
      await team.submitMember(renamed, "demo"),
      await team.setActive(ana, false, "demo"),
      await team.linkAccount(ana, "jira", "someone", "demo"),
      await team.removeMember(ana, "demo"),
      await team.addFromJira(["someone"], "demo"),
      await notes.createNote(ana, "theirs", "demo"),
      await notes.tickNote(mine, true, "demo"),
      await notes.removeNote(mine, "demo"),
    ];
    // The Presence page returns an error code and words it in the reader's language, so it gets its own check.
    const presenceResults = [
      await presence.paint([{ memberId: ana, day }], "office", "demo"),
      await presence.bookRange(ana, day, day, "sick", "demo"),
      await presence.markOfficeToday("demo"),
    ];
    // The reason matters: some of these would be refused anyway here (no directory account, a day off today).
    for (const [i, result] of results.entries()) {
      expect(result.ok).toBe(false);
      // Notes answer with the code "stale" (the page shows its words); the other saves still answer in English.
      const isNote = i >= 5 && i <= 7;
      expect(JSON.stringify(result)).toContain(isNote ? '"stale"' : "Troop now shows other data than this page.");
    }
    for (const result of presenceResults) {
      expect(result).toEqual({ ok: false, error: "stale" });
    }
    expect(db.listMembers()).toEqual(people);
    expect(db.listNotes(ana)).toEqual(ourNotes);
    expect(marked()).toEqual(marksBefore);
  });

  it("refuses the Settings saves and removals of an old tab in both directions and writes nothing", async () => {
    const day = "2026-03-02";
    const state = () => {
      const now = db.getMode();
      const out = (["live", "demo"] as const).map((m) => {
        db.setMode(m);
        return { settings: db.getSettings(), holidays: db.listHolidays() };
      });
      db.setMode(now);
      return out;
    };
    for (const [page, current] of [
      ["live", "demo"],
      ["demo", "live"],
    ] as const) {
      db.setMode(current);
      // The same day is a holiday on the data set now shown, so a removal from the old tab would hit it.
      db.setHoliday(day, "Office closed");
      const before = state();
      const results = [
        await settings.saveStages(
          page,
          form({ devStatuses: "Doing", reviewStatuses: "Review", doneStatuses: "Done", blockedStatuses: "" }),
        ),
        await settings.saveWorkWeek(page, form({ day: "1" })),
        await settings.saveHebrewHolidays(page, form({ hebrewHolidays: "on" })),
        await settings.saveWordsModel(page, "accurate"),
        await settings.addHoliday(page, form({ day: "2026-03-03", name: "Team day" })),
        await settings.removeHoliday(page, day),
        await settings.saveHistory(page, form({ historyDays: "90" })),
      ];
      for (const result of results)
        expect(result).toEqual({ ok: false, message: "Troop now shows other data than this page. Reload the page." });
      expect(state()).toEqual(before);
      db.setHoliday(day, null);
    }
    db.setMode("live");
  });
});
