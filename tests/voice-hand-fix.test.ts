import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "muster-fix-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const about = { title: "Retro", day: "2026-01-05", kind: "retro" } as const;
/** Six lines, said by S1, S2, S3 in turn: line n is said by voice (n - 1) mod 3. */
const transcript = () => ({
  voices: ["S1", "S2", "S3"],
  lines: Array.from({ length: 6 }, (_, i) => ({ voice: i % 3, at: i * 10, text: `Line ${i + 1}` })),
  seconds: 60,
});
const voiceOfLines = (id: number) => store.listLines(id).map((l) => l.voiceId);

describe("moving lines by hand", () => {
  it("moves one line, or a range, and changes nothing else", async () => {
    const id = (await actions.importMeeting(about, transcript())).id!;
    const [s1, s2, s3] = store.listVoices(id).map((v) => v.id);
    expect((await actions.moveLines(id, 2, 2, s1, "live")).ok).toBe(true);
    expect(voiceOfLines(id)).toEqual([s1, s1, s3, s1, s2, s3]);
    expect((await actions.moveLines(id, 3, 5, s2, "live")).ok).toBe(true);
    expect(voiceOfLines(id)).toEqual([s1, s1, s2, s2, s2, s3]);
  });
  it("gives a line to a new voice named with the next number, under a never-used id", async () => {
    const id = (await actions.importMeeting(about, transcript())).id!;
    const before = store.listVoices(id).map((v) => v.id);
    expect((await actions.moveLines(id, 1, 1, null, "live")).ok).toBe(true);
    const [fresh] = store.listVoices(id).filter((v) => v.label === "Speaker 1");
    expect(fresh?.id).toBeGreaterThan(Math.max(...before));
    expect(voiceOfLines(id)[0]).toBe(fresh?.id);
    expect((await actions.moveLines(id, 2, 2, null, "live")).ok).toBe(true);
    expect(store.listVoices(id).map((v) => v.label)).toContain("Speaker 2");
  });
  it("removes an emptied voice with no name, person or task, and keeps a named one or one with a task", async () => {
    const id = (await actions.importMeeting(about, transcript())).id!;
    const [s1, s2] = store.listVoices(id);
    await actions.setVoice(s1!.id, null, "Dana", "live");
    await actions.createPoint(id, "todo", "Write the test", s2!.id, null, "live");
    expect((await actions.moveLines(id, 1, 6, s2!.id, "live")).ok).toBe(true);
    expect(store.listVoices(id).map((v) => v.label)).toEqual(["S1", "S2"]);
    expect((await actions.moveLines(id, 1, 6, s1!.id, "live")).ok).toBe(true);
    expect(store.listVoices(id).map((v) => v.label)).toEqual(["S1", "S2"]);
    expect(store.listPoints(id)[0]).toMatchObject({ voiceId: s2!.id, text: "Write the test" });
  });
  it("merges a voice into another with its lines and tasks, keeps the name, and loses no line", async () => {
    const id = (await actions.importMeeting(about, transcript())).id!;
    const [s1, s2, s3] = store.listVoices(id);
    await actions.setVoice(s2!.id, null, "Noor", "live");
    await actions.createPoint(id, "todo", "Send the notes", s1!.id, null, "live");
    expect((await actions.mergeVoices(s1!.id, s2!.id, "live")).ok).toBe(true);
    expect(store.listVoices(id).map((v) => v.id)).toEqual([s2!.id, s3!.id]);
    expect(store.listVoices(id)[0]).toMatchObject({ name: "Noor" });
    expect(store.listLines(id)).toHaveLength(6);
    expect(voiceOfLines(id).filter((v) => v === s2!.id)).toHaveLength(4);
    expect(store.listPoints(id)[0]).toMatchObject({ voiceId: s2!.id, text: "Send the notes" });
    // The other way round: a voice with no name takes the name of the one it merges into.
    expect((await actions.mergeVoices(s2!.id, s3!.id, "live")).ok).toBe(true);
    expect(store.listVoices(id)).toMatchObject([{ id: s3!.id, name: "Noor" }]);
    expect(store.listLines(id)).toHaveLength(6);
  });
  it("keeps a suggested name suggested when it merges into an unnamed voice", async () => {
    const id = (await actions.importMeeting(about, transcript())).id!;
    const [s1, s2, s3] = store.listVoices(id).map((v) => v.id);
    db.db()
      .prepare(
        "INSERT INTO member (id, name, role, focus, jiraAccountId, githubLogin, active) VALUES (1, 'Ana', 'Web', 80, 'j1', 'ana', 1)",
      )
      .run();
    db.db().prepare("UPDATE voice SET memberId=1, name='Ana', suggested=1 WHERE id=?").run(s1!);
    expect((await actions.mergeVoices(s1!, s2!, "live")).ok).toBe(true);
    expect(store.listVoices(id).find((v) => v.id === s2)).toMatchObject({ memberId: 1, name: "Ana", suggested: 1 });
    expect(store.meetingRows().find((m) => m.id === id)?.people).toEqual([]);
    // A confirmed name merged into an unnamed voice stays confirmed.
    db.db().prepare("UPDATE voice SET memberId=1, name='Ana', suggested=0 WHERE id=?").run(s2!);
    expect((await actions.mergeVoices(s2!, s3!, "live")).ok).toBe(true);
    expect(store.listVoices(id).find((v) => v.id === s3)).toMatchObject({ memberId: 1, name: "Ana", suggested: 0 });
  });
  it("replaces a suggested name with a confirmed one or a typed one when it merges into that voice", async () => {
    db.db()
      .prepare(
        "INSERT INTO member (id, name, role, focus, jiraAccountId, githubLogin, active) VALUES (2, 'Ben', 'Web', 60, 'j2', 'ben', 1)",
      )
      .run();
    const id = (await actions.importMeeting(about, transcript())).id!;
    const [s1, s2] = store.listVoices(id).map((v) => v.id);
    db.db().prepare("UPDATE voice SET memberId=1, name='Ana', suggested=1 WHERE id=?").run(s2!);
    db.db().prepare("UPDATE voice SET memberId=2, name='Ben', suggested=0 WHERE id=?").run(s1!);
    expect((await actions.mergeVoices(s1!, s2!, "live")).ok).toBe(true);
    expect(store.listVoices(id).find((v) => v.id === s2)).toMatchObject({ memberId: 2, name: "Ben", suggested: 0 });

    const typed = (await actions.importMeeting(about, transcript())).id!;
    const [t1, t2] = store.listVoices(typed).map((v) => v.id);
    db.db().prepare("UPDATE voice SET memberId=1, name='Ana', suggested=1 WHERE id=?").run(t2!);
    db.db().prepare("UPDATE voice SET memberId=NULL, name='Guest', suggested=0 WHERE id=?").run(t1!);
    db.db()
      .prepare("INSERT INTO voice_print (voiceId, model, print, seconds) VALUES (?,?,?,?)")
      .run(t2!, "test", "[]", 10);
    expect((await actions.mergeVoices(t1!, t2!, "live")).ok).toBe(true);
    expect(store.listVoices(typed).find((v) => v.id === t2)).toMatchObject({
      memberId: null,
      name: "Guest",
      suggested: 0,
    });
    expect(db.db().prepare("SELECT 1 AS found FROM voice_print WHERE voiceId=?").all(t2!)).toEqual([]);
  });
  it("refuses a voice of another meeting, old data, a transcript being written, and a running summary", async () => {
    const other = (await actions.importMeeting(about, transcript())).id!;
    const elsewhere = store.listVoices(other)[0]!.id;
    const id = store.addRecording(about, 2);
    store.saveTranscript("live", id, transcript());
    const [s1, s2] = store.listVoices(id);
    const lines = store.listLines(id);

    expect((await actions.moveLines(id, 1, 1, elsewhere, "live")).ok).toBe(false);
    expect((await actions.mergeVoices(s1!.id, elsewhere, "live")).ok).toBe(false);
    expect((await actions.moveLines(id, 1, 1, s2!.id, "demo")).ok).toBe(false);
    expect((await actions.mergeVoices(s1!.id, s2!.id, "demo")).ok).toBe(false);

    store.setRecording("live", id, { state: "working" });
    expect((await actions.moveLines(id, 1, 1, s2!.id, "live")).message).toContain("being written");
    expect((await actions.mergeVoices(s1!.id, s2!.id, "live")).message).toContain("being written");
    store.setRecording("live", id, { state: "done" });

    store.startJob("live", id, 1, true);
    expect((await actions.moveLines(id, 1, 1, s2!.id, "live")).message).toContain("summary");
    expect((await actions.mergeVoices(s1!.id, s2!.id, "live")).message).toContain("summary");
    store.failJob("live", id, "Stopped.");

    // Nothing changed in any refused case.
    expect(store.listLines(id)).toEqual(lines);
    expect(store.listVoices(id).map((v) => v.label)).toEqual(["S1", "S2", "S3"]);
    expect(store.listVoices(other)[0]).toMatchObject({ label: "S1" });
  });
});

describe("prints left by an earlier merge", () => {
  it("are dropped when the file opens again, and the prints of others stay", async () => {
    const id = (await actions.importMeeting(about, transcript())).id!;
    const [guest, unnamed, cy] = store.listVoices(id).map((v) => v.id);
    db.db()
      .prepare(
        "INSERT INTO member (id, name, role, focus, jiraAccountId, githubLogin, active) VALUES (3, 'Cy', 'Web', 70, 'j3', 'cy', 1)",
      )
      .run();
    db.db().prepare("UPDATE voice SET memberId=NULL, name='Guest', suggested=0 WHERE id=?").run(guest!);
    db.db().prepare("UPDATE voice SET memberId=3, name='Cy', suggested=0 WHERE id=?").run(cy!);
    const put = db.db().prepare("INSERT INTO voice_print (voiceId, model, print, seconds) VALUES (?,?,?,?)");
    for (const v of [guest!, unnamed!, cy!]) put.run(v, "test", "[]", 10);

    // The file is opened again, as after a restart.
    vi.resetModules();
    db = await import("@/lib/db");
    store = await import("@/lib/meetings/store");
    actions = await import("@/app/meetings/actions");

    expect((await actions.setVoice(guest!, 3, "", "live")).ok).toBe(true);
    const left = db
      .db()
      .prepare("SELECT voiceId FROM voice_print WHERE voiceId IN (?,?,?) ORDER BY voiceId")
      .all(guest!, unnamed!, cy!)
      .map((r) => Number(r.voiceId));
    expect(left).toEqual([unnamed!, cy!].sort((a, b) => a - b));
  });
});

describe("a stopped summary after a fix", () => {
  it("writes the notes again after lines move or voices merge, and keeps the corrections", async () => {
    const id = (await actions.importMeeting(about, transcript())).id!;
    const [s1, s2, s3] = store.listVoices(id).map((v) => v.id);
    const stopped = () => {
      store.startJob("live", id, 2, true);
      store.savePart("live", id, 1, "notes of lines 1 to 3");
      store.savePart("live", id, store.FIX_FROM + 1, "corrected line 1");
      store.failJob("live", id, "Stopped.");
    };
    stopped();
    expect((await actions.moveLines(id, 2, 2, s1!, "live")).ok).toBe(true);
    expect([...store.savedParts("live", id).keys()]).toEqual([store.FIX_FROM + 1]);

    stopped();
    expect((await actions.mergeVoices(s2!, s3!, "live")).ok).toBe(true);
    expect([...store.savedParts("live", id).keys()]).toEqual([store.FIX_FROM + 1]);
  });
});
