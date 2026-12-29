import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-meeting-review-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let notes: typeof import("@/lib/knowledge/store");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  notes = await import("@/lib/knowledge/store");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function meeting(): number {
  return store.addMeeting(
    { title: "Vault rotation", day: "2026-01-05", kind: "retro" },
    {
      voices: ["Speaker 1"],
      lines: [
        { voice: 0, at: 0, text: "Build the renewal sidecar." },
        { voice: 0, at: 30, text: "Tokens expire after a day." },
      ],
      seconds: 60,
    },
  );
}
function member(name: string): number {
  return db.saveMember({
    name,
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
}
function added(meetingId: number, kind: "todo" | "decision" | "question", text: string, line: number | null = null) {
  store.addPoint(meetingId, kind, text);
  const p = store.listPoints(meetingId).find((x) => x.text === text && x.kind === kind)!;
  db.db().prepare("UPDATE meeting_point SET line=? WHERE id=?").run(line, p.id);
  return p.id;
}
const state = (id: number) => store.pointById(id)?.state;

describe("checking a task", () => {
  it("needs an owner, is kept when the database is opened again, and can be checked again", async () => {
    const id = meeting();
    const task = added(id, "todo", "Build the sidecar", 1);
    expect((await actions.checkTask(task, "live")).ok).toBe(false);
    expect(state(task)).toBe("suggested");

    const noa = member("Noa");
    expect((await actions.saveTask(task, "Build the token sidecar", `m${noa}`, "2026-01-08", "live")).ok).toBe(true);
    expect(store.pointById(task)).toMatchObject({
      text: "Build the token sidecar",
      memberId: noa,
      owner: "Noa",
      due: "2026-01-08",
      state: "checked",
    });
    const again = new DatabaseSync(join(dir, "muster.db"));
    expect(again.prepare("SELECT state FROM meeting_point WHERE id=?").get(task)?.state).toBe("checked");
    again.close();

    expect((await actions.uncheckTask(task, "live")).ok).toBe(true);
    expect(state(task)).toBe("suggested");
    expect((await actions.checkTask(task, "live")).ok).toBe(true);
    expect((await actions.checkTask(task, "demo")).ok).toBe(false);
  });

  it("keeps the day the words name after Correct, and saves nothing when the check is refused", async () => {
    const id = meeting();
    const noa = member("Noa Due");
    store.addPoint(id, "todo", "Send it tomorrow", null, db.listMembers().find((m) => m.id === noa)!);
    const task = store.listPoints(id).find((p) => p.text === "Send it tomorrow")!.id;
    expect((await actions.checkTask(task, "live")).ok).toBe(true);
    expect(store.pointById(task)).toMatchObject({ state: "checked", due: "2026-01-06" });

    const unowned = added(id, "todo", "Send it tomorrow too");
    expect((await actions.checkTask(unowned, "live")).ok).toBe(false);
    expect(store.pointById(unowned)).toMatchObject({ state: "suggested", due: null });
  });

  it("hides a task that is not one, and brings it back unchecked", async () => {
    const id = meeting();
    const task = added(id, "todo", "Not really a task");
    expect((await actions.dismissPoint(task, "live")).ok).toBe(true);
    expect(store.listPoints(id)).toEqual([]);
    expect((await actions.restorePoints(id, "live")).ok).toBe(true);
    expect(store.listPoints(id)).toMatchObject([{ id: task, state: "suggested" }]);
  });
});

describe("summary, decisions and questions", () => {
  it("keeps the lead's summary and marks it edited", async () => {
    const id = meeting();
    expect((await actions.saveSummary(id, "  ", "live")).ok).toBe(false);
    expect((await actions.saveSummary(id, "Tokens now renew by themselves.", "live")).ok).toBe(true);
    expect(store.getMeeting(id)).toMatchObject({ summary: "Tokens now renew by themselves.", summaryEdited: 1 });
  });

  it("saves a decision to Knowledge once, and Undo takes the note out", async () => {
    const id = meeting();
    const decision = added(id, "decision", "Tokens live for a day", 2);
    const count = () => notes.listNotes().filter((n) => n.text === "Tokens live for a day").length;
    await actions.saveDecision(decision, true, "live");
    await actions.saveDecision(decision, true, "live");
    expect(count()).toBe(1);
    expect(state(decision)).toBe("checked");
    await actions.saveDecision(decision, false, "live");
    expect(count()).toBe(0);
    expect(state(decision)).toBe("suggested");
  });

  it("turns a question into one task with no owner, and takes it off the open list", async () => {
    const id = meeting();
    const question = added(id, "question", "What if Vault is down?", 2);
    await actions.turnIntoTask(question, true, "live");
    await actions.turnIntoTask(question, false, "live");
    await actions.turnIntoTask(question, true, "live");
    const tasks = store.listPoints(id).filter((p) => p.kind === "todo");
    expect(tasks).toMatchObject([{ text: "What if Vault is down?", line: 2, owner: "", memberId: null }]);
    expect(store.openQuestions().map((p) => p.id)).not.toContain(question);
  });
});

describe("a 1:1 and Knowledge", () => {
  const noteTexts = async () => (await import("@/lib/ask-tools")).loadData().notes.map((n) => n.text);

  it("refuses a 1:1 decision, and takes out the notes of a meeting that becomes a 1:1", async () => {
    const noa = member("Noa One");
    const retro = meeting();
    const decision = added(retro, "decision", "Plan for Noa zs1", 2);
    expect((await actions.saveDecision(decision, true, "live")).ok).toBe(true);
    expect(await noteTexts()).toContain("Plan for Noa zs1");

    expect((await actions.editMeeting(retro, "1:1 with Noa", "oneonone", "live", noa)).ok).toBe(true);
    expect(await noteTexts()).not.toContain("Plan for Noa zs1");
    expect(store.pointById(decision)).toMatchObject({ noteId: null, state: "suggested" });
    expect((await actions.saveDecision(decision, true, "live")).ok).toBe(false);

    const oneOnOne = store.addMeeting(
      { title: "1:1 zs2", day: "2026-01-05", kind: "oneonone", withId: noa, withName: "Noa One" },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Private words zs2." }], seconds: 10 },
    );
    const private_ = added(oneOnOne, "decision", "Private plan zs2", 1);
    expect((await actions.saveDecision(private_, true, "live")).ok).toBe(false);
    expect(await noteTexts()).not.toContain("Private plan zs2");
    expect(state(private_)).toBe("suggested");
  });

  it("keeps a newer note that got the id of a deleted decision note", async () => {
    const noa = member("Noa Two");
    const retro = meeting();
    const decision = added(retro, "decision", "Rotate weekly zs3", 2);
    expect((await actions.saveDecision(decision, true, "live")).ok).toBe(true);
    const noteId = store.pointById(decision)!.noteId!;
    notes.deleteNote(noteId);
    expect(notes.addNote("Other", "Unrelated note zs3")).toBe(noteId);

    expect((await actions.editMeeting(retro, "1:1 with Noa", "oneonone", "live", noa)).ok).toBe(true);
    expect(await noteTexts()).toContain("Unrelated note zs3");
  });
});

describe("a draft of one task", () => {
  it("holds only that point", async () => {
    db.setMode("demo");
    try {
      const { draftTasks } = await import("@/lib/meetings/tasks");
      const found = store
        .listMeetings()
        .filter((m) => m.kind !== "oneonone")
        .flatMap((m) => store.listPoints(m.id))
        .find((p) => p.kind === "todo" && !p.done)!;
      const offline = { fetch: () => Promise.reject(new Error("no network")) };
      const answer = await draftTasks(found.meetingId, offline, found.id);
      expect(answer.drafts?.map((d) => d.pointId)).toEqual([found.id]);
    } finally {
      db.setMode("live");
    }
  });
});

describe("the screen", () => {
  it("shows every task's words with no click, in Hebrew and right to left", async () => {
    const id = meeting();
    added(id, "todo", "לבנות sidecar", 1);
    added(id, "decision", "תוקף של יום", 2);
    store.editSummary(id, "מעכשיו ה-token מתחדש לבד.");
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const { StringsProvider } = await import("@/components/strings");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const html = renderToStaticMarkup(createElement(StringsProvider, { lang: "he" }, page));
    expect(html).toContain('<div dir="rtl" lang="he"');
    expect(html).toContain("Build the renewal sidecar.");
    for (const words of ["משימות מהפגישה", "בחירת אחראי", "עדיין אין אחראי", "החלטות", "למשימה הבאה", "עריכה"])
      expect(html).toContain(words);
    for (const words of ["Tasks from this meeting", "Choose owner", "No owner yet", "Decisions", "Check next task"])
      expect(html).not.toContain(words);
  });

  it("says a due day of an old meeting as a date, never as tomorrow", async () => {
    const id = meeting();
    const noa = member("Noa Old");
    const task = added(id, "todo", "Ship the old thing", 1);
    store.editPoint(task, { due: "2026-01-06", who: { voiceId: null, memberId: noa, owner: "Noa Old" } });
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const { StringsProvider } = await import("@/components/strings");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const html = renderToStaticMarkup(createElement(StringsProvider, { lang: "he" }, page));
    expect(html).toContain("Ship the old thing");
    // "by tomorrow" would count from the meeting's day, a date already past.
    expect(html).not.toContain("עד מחר");
  });
});
