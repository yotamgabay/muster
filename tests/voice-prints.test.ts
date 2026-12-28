import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { match, mergeSame, PRINT_MODEL } from "@/lib/meetings/prints";
import type { Transcript } from "@/lib/types";
import { FILES } from "@/worker/transcribe";
import { type Local, tell, toTurns } from "@/worker/voices";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "muster-voice-prints-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let recording: typeof import("@/lib/meetings/recording");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  recording = await import("@/lib/meetings/recording");
  // A new data folder starts on the sample data, and the meetings below are saved to the real one.
  db.setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
// Every print is forgotten after each test, so one test's voices never match another's.
afterEach(() => store.forgetVoices());

const P = (print: number[], seconds = 20) => ({ print, seconds });
const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };
const person = (name: string) =>
  db.saveMember({ name, role: "", focus: 100, jiraAccountId: null, githubLogin: null, active: true, groupName: "" });
const member = (id: number) => db.listMembers().find((m) => m.id === id)!;
/** One voice per print, each with one line. */
function talk(prints: ({ print: number[]; seconds: number } | null)[]): Transcript {
  return {
    voices: prints.map((_, i) => `Speaker ${i + 1}`),
    lines: prints.map((_, i) => ({ voice: i, at: i * 5, text: `Line from ${i + 1}` })),
    seconds: 10,
    prints,
  };
}
function meeting(t: Transcript): number {
  const id = store.addRecording(about, 2);
  store.saveTranscript("live", id, t);
  return id;
}
const voicesOf = (id: number) => store.listVoices(id);
const printRows = () => Number(db.db("live").prepare("SELECT COUNT(*) AS n FROM voice_print").get()?.n ?? 0);
const remembered = (id: number) => store.rememberedVoices().find((p) => p.id === id);

describe("matching and merging, as pure functions", () => {
  const known = [
    { memberId: 1, print: [1, 0, 0], seconds: 30 },
    { memberId: 2, print: [0, 1, 0], seconds: 30 },
  ];

  it("matches a voice close to one person, and no one far away", () => {
    expect(match([P([1, 0.1, 0])], known)).toEqual([1]);
    expect(match([P([0, 0, 1])], known)).toEqual([null]);
  });

  it("leaves near ties, short voices, missing prints and other lengths unnamed", () => {
    expect(match([P([1, 1, 0])], known)).toEqual([null]);
    expect(match([P([1, 0.05, 0], 14)], known)).toEqual([null]);
    expect(match([null], known)).toEqual([null]);
    expect(match([P([1, 0])], known)).toEqual([null]);
  });

  it("does not match a person whose speech is too short to remember", () => {
    expect(match([P([1, 0, 0])], [{ memberId: 1, print: [1, 0, 0], seconds: 10 }])).toEqual([null]);
  });

  it("merges voices of one person in order, blends their prints and renumbers them", () => {
    const t: Transcript = {
      voices: ["Speaker 1", "Speaker 2", "Speaker 3"],
      lines: [
        { voice: 0, at: 0, text: "a" },
        { voice: 1, at: 5, text: "b" },
        { voice: 2, at: 9, text: "c" },
        { voice: 0, at: 12, text: "d" },
      ],
      seconds: 20,
      prints: [P([1, 0, 0]), P([1, 0.01, 0]), P([0, 0, 1])],
    };
    const out = mergeSame(t, [1, 1, null]);
    expect(out.transcript.voices).toEqual(["Speaker 1", "Speaker 2"]);
    expect(out.transcript.lines.map((l) => [l.voice, l.text])).toEqual([
      [0, "a"],
      [0, "b"],
      [1, "c"],
      [0, "d"],
    ]);
    expect(out.matches).toEqual([1, null]);
    expect(out.transcript.prints?.[0]?.seconds).toBe(40);
    expect(out.transcript.prints?.[0]?.print[1]).toBeCloseTo(0.005, 3);
    expect(out.transcript.prints?.[1]).toEqual(P([0, 0, 1]));
  });

  it("never merges voices without a match", () => {
    const t = talk([P([1, 0, 0]), P([1, 0, 0])]);
    const out = mergeSame(t, [null, null]);
    expect(out.transcript.voices).toHaveLength(2);
    expect(out.matches).toEqual([null, null]);
  });

  it("uses the same voice model as the worker", () => {
    expect(PRINT_MODEL).toBe(FILES.voices[1].slice(0, 12));
  });
});

describe("the worker's prints", () => {
  const local = (print: number[], seconds: number, at: number): Local => ({
    print,
    seconds,
    turns: [{ start: at, end: at + seconds }],
  });

  it("gives each print by speaker number, from the voice's own speech", () => {
    const locals = [local([1, 0, 0], 20, 0), local([0, 1, 0], 20, 30), local([1, 0, 0.01], 4, 60)];
    const t = tell(locals, 2);
    expect(t.turns.map((x) => x.speaker)).toEqual([0, 1, 0]);
    expect(toTurns(locals, 2)).toEqual(t.turns);
    expect(t.prints[0]?.seconds).toBe(20);
    expect(t.prints[0]?.print[0]).toBeCloseTo(1);
    expect(t.prints[1]?.print[1]).toBeCloseTo(1);
  });

  it("gives no print to a speaker heard only briefly", () => {
    const t = tell([local([1, 0, 0], 20, 0), local([0, 1, 0], 4, 30)], 2);
    expect(t.turns.map((x) => x.speaker)).toEqual([0, 1]);
    expect(t.prints[1]).toBeNull();
  });

  it("reorders prints with the speakers of the transcript", () => {
    const segments = [
      { speaker: 1, start: 0, end: 1, text: "x" },
      { speaker: 0, start: 2, end: 3, text: "y" },
    ];
    const t = recording.toTranscript(segments, 5, [P([1, 0, 0]), P([0, 1, 0])]);
    expect(t.voices).toEqual(["Speaker 1", "Speaker 2"]);
    expect(t.prints).toEqual([P([0, 1, 0]), P([1, 0, 0])]);
    expect(recording.toTranscript(segments, 5).prints).toBeUndefined();
  });
});

describe("remembering voices in the meetings", () => {
  it("suggests the name of a remembered person for a near voice (criterion 1)", () => {
    const noor = person("Noor");
    const first = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(first)[0]!.id, { member: member(noor) });
    const second = meeting(talk([P([1, 0.1, 0])]));
    const v = voicesOf(second)[0]!;
    expect(v.memberId).toBe(noor);
    expect(v.name).toBe("Noor");
    expect(!!v.suggested).toBe(true);
  });

  it("leaves far voices, near ties and short voices unnamed (criterion 2)", () => {
    const ana = person("Ana");
    const ben = person("Ben");
    const base = meeting(talk([P([1, 0, 0]), P([0, 1, 0])]));
    const [a, b] = voicesOf(base);
    store.nameVoice(a!.id, { member: member(ana) });
    store.nameVoice(b!.id, { member: member(ben) });
    const later = meeting(talk([P([0, 0, 1]), P([1, 1, 0]), P([1, 0, 0], 14)]));
    expect(voicesOf(later).map((v) => [v.memberId, !!v.suggested])).toEqual([
      [null, false],
      [null, false],
      [null, false],
    ]);
  });

  it("becomes one voice when two new voices are close to the same person (criterion 3)", () => {
    const dana = person("Dana");
    const base = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(base)[0]!.id, { member: member(dana) });
    const id = meeting({
      voices: ["Speaker 1", "Speaker 2"],
      lines: [
        { voice: 0, at: 0, text: "one" },
        { voice: 1, at: 5, text: "two" },
        { voice: 0, at: 9, text: "three" },
      ],
      seconds: 12,
      prints: [P([1, 0.02, 0]), P([1, 0, 0.03])],
    });
    const voices = voicesOf(id);
    expect(voices).toHaveLength(1);
    expect(voices[0]!.memberId).toBe(dana);
    expect(!!voices[0]!.suggested).toBe(true);
    const lines = store.listLines(id);
    expect(lines.map((l) => l.text)).toEqual(["one", "two", "three"]);
    expect(lines.every((l) => l.voiceId === voices[0]!.id)).toBe(true);
  });

  it("counts a print only once its name is confirmed (criterion 4)", () => {
    const sam = person("Sam");
    const base = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(base)[0]!.id, { member: member(sam) });
    const later = meeting(talk([P([1, 0.05, 0])]));
    const v = voicesOf(later)[0]!;
    expect(remembered(sam)?.meetings).toBe(1);
    expect(store.confirmVoice(v.id)).toBe(true);
    const after = voicesOf(later)[0]!;
    expect(after.memberId).toBe(sam);
    expect(after.name).toBe("Sam");
    expect(!!after.suggested).toBe(false);
    expect(remembered(sam)?.meetings).toBe(2);
    expect(store.confirmVoice(999_999)).toBe(false);
  });

  it("does not confirm a suggestion that was removed elsewhere (criterion 4)", () => {
    const tia = person("Tia");
    const base = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(base)[0]!.id, { member: member(tia) });
    const later = meeting(talk([P([1, 0.05, 0])]));
    const v = voicesOf(later)[0]!;
    store.nameVoice(v.id, { name: "" });
    expect(store.confirmVoice(v.id)).toBe(false);
    expect(voicesOf(later)[0]).toMatchObject({ memberId: null, name: "" });
  });

  it("removes a suggestion only while it is still one (criterion 4)", () => {
    const uma = person("Uma");
    const base = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(base)[0]!.id, { member: member(uma) });
    const later = meeting(talk([P([1, 0.05, 0])]));
    const v = voicesOf(later)[0]!;
    // Another tab confirms the name, then this tab's Remove is pressed.
    expect(store.confirmVoice(v.id)).toBe(true);
    expect(store.nameVoice(v.id, { name: "" }, true)).toBe(false);
    expect(voicesOf(later)[0]).toMatchObject({ memberId: uma, name: "Uma" });
    // Another tab types a different name: that one stays too.
    store.nameVoice(v.id, { name: "Noor" });
    expect(store.nameVoice(v.id, { name: "" }, true)).toBe(false);
    expect(voicesOf(later)[0]).toMatchObject({ memberId: null, name: "Noor" });
    // A voice that is still suggested is cleared.
    const again = meeting(talk([P([1, 0.02, 0])]));
    expect(store.nameVoice(voicesOf(again)[0]!.id, { name: "" }, true)).toBe(true);
    expect(voicesOf(again)[0]).toMatchObject({ memberId: null, name: "", suggested: 0 });
  });

  it("tells an old page's Remove that the suggestion is gone (criterion 4)", async () => {
    const actions = await import("@/app/meetings/actions");
    const ivy = person("Ivy");
    const base = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(base)[0]!.id, { member: member(ivy) });
    const later = meeting(talk([P([1, 0.05, 0])]));
    const v = voicesOf(later)[0]!;
    store.confirmVoice(v.id);
    expect(await actions.removeSuggestion(v.id, "live")).toEqual({
      ok: false,
      message: "That suggestion is no longer there. Reload the page.",
    });
    expect(voicesOf(later)[0]).toMatchObject({ memberId: ivy, name: "Ivy" });
  });

  it("removes a suggestion, and renaming moves the print to the new person (criterion 5)", () => {
    const lee = person("Lee");
    const kim = person("Kim");
    const base = meeting(talk([P([1, 0, 0])]));
    const id = voicesOf(base)[0]!.id;
    store.nameVoice(id, { member: member(lee) });
    store.nameVoice(id, { name: "" });
    // Cleared: unnamed, so the print is not attributed to anyone, but it is kept for a later name.
    expect(voicesOf(base)[0]).toMatchObject({ memberId: null, name: "" });
    expect(printRows()).toBe(1);
    store.nameVoice(id, { member: member(lee) });
    expect(remembered(lee)).toBeDefined();
    store.nameVoice(id, { member: member(kim) });
    expect(store.rememberedVoices().map((p) => p.id)).toEqual([kim]);
  });

  it("forgets the print of one person, everyone, a member and a meeting (criterion 6)", () => {
    // A typed outsider name is a guest now, and its print is kept (see guests.test.ts).
    const typed = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(typed)[0]!.id, { name: "Dana from design" });
    expect(printRows()).toBe(1);
    store.forgetVoices();

    const ari = person("Ari");
    const base = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(base)[0]!.id, { member: member(ari) });
    expect(printRows()).toBe(1);
    store.forgetVoice(ari);
    expect(printRows()).toBe(0);

    const gil = person("Gil");
    const g = meeting(talk([P([0, 1, 0])]));
    store.nameVoice(voicesOf(g)[0]!.id, { member: member(gil) });
    const yael = person("Yael");
    const y = meeting(talk([P([0, 0, 1])]));
    store.nameVoice(voicesOf(y)[0]!.id, { member: member(yael) });
    expect(store.hasPrints()).toBe(true);
    store.forgetVoices();
    expect(store.hasPrints()).toBe(false);

    const again = meeting(talk([P([0, 0, 1])]));
    store.nameVoice(voicesOf(again)[0]!.id, { member: member(yael) });
    db.deleteMember(yael);
    expect(printRows()).toBe(0);

    const gone = meeting(talk([P([0, 1, 0])]));
    store.nameVoice(voicesOf(gone)[0]!.id, { member: member(gil) });
    expect(printRows()).toBe(1);
    store.deleteMeeting(gone);
    expect(printRows()).toBe(0);
  });

  it("keeps the print of a voice that takes a guest's name in a merge", () => {
    const id = meeting(talk([P([1, 0, 0]), P([0, 1, 0])]));
    const [a, b] = voicesOf(id);
    // A guest's name, not a team member's: an earlier test here saves a member "Dana", and a member's name makes no guest.
    store.nameVoice(a!.id, { name: "Dana from design" });
    expect(store.mergeVoices(a!.id, b!.id)).toBe(true);
    expect(voicesOf(id)).toMatchObject([{ id: b!.id, memberId: null, name: "Dana from design" }]);
    // The print of `a` went with its voice; `b` now names a guest, so its own print stays.
    expect(printRows()).toBe(1);
  });

  it("clears a deleted member's suggestions, and keeps confirmed names as text (criterion 7)", () => {
    const roy = person("Roy");
    const confirmed = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(confirmed)[0]!.id, { member: member(roy) });
    const pending = meeting(talk([P([1, 0.02, 0])]));
    expect(!!voicesOf(pending)[0]!.suggested).toBe(true);
    db.deleteMember(roy);
    expect(voicesOf(pending)[0]).toMatchObject({ memberId: null, name: "", suggested: 0 });
    expect(voicesOf(confirmed)[0]).toMatchObject({ memberId: null, name: "Roy" });
  });

  it("keeps prints out of voice rows and lines (criterion 8)", () => {
    const id = meeting(talk([P([1, 0, 0])]));
    expect(Object.keys(voicesOf(id)[0]!)).not.toContain("print");
    expect(Object.keys(store.listAllVoices()[0]!)).not.toContain("print");
    expect(Object.keys(store.listLines(id)[0]!)).not.toContain("print");
  });

  it("lists exactly the people with a usable confirmed print (criterion 9)", () => {
    const ada = person("Ada");
    const bo = person("Bo");
    const id = meeting(talk([P([1, 0, 0]), P([0, 1, 0], 5)]));
    const [first, second] = voicesOf(id);
    store.nameVoice(first!.id, { member: member(ada) });
    store.nameVoice(second!.id, { member: member(bo) });
    expect(store.rememberedVoices()).toEqual([{ id: ada, name: "Ada", meetings: 1 }]);
  });

  it("tells namesakes apart in the list, as the meeting page does", () => {
    const noa = (role: string) =>
      db.saveMember({
        name: "Noa",
        role,
        focus: 100,
        jiraAccountId: null,
        githubLogin: null,
        active: true,
        groupName: "",
      });
    const dev = noa("Developer");
    const qa = noa("QA");
    const id = meeting(talk([P([1, 0, 0]), P([0, 1, 0])]));
    const [a, b] = voicesOf(id);
    store.nameVoice(a!.id, { member: member(dev) });
    store.nameVoice(b!.id, { member: member(qa) });
    expect(remembered(dev)?.name).toBe("Noa (Developer)");
    expect(remembered(qa)?.name).toBe("Noa (QA)");
    // The suffix counts every member, so it stays when the other namesake is forgotten.
    store.forgetVoice(dev);
    expect(store.rememberedVoices()).toEqual([{ id: qa, name: "Noa (QA)", meetings: 1 }]);
  });

  it("changes nothing for a transcript without prints, and keeps a name when written again", () => {
    const plain = meeting({
      voices: ["Speaker 1", "Speaker 2"],
      lines: [
        { voice: 0, at: 0, text: "first" },
        { voice: 1, at: 5, text: "second" },
      ],
      seconds: 10,
    });
    expect(voicesOf(plain).map((v) => [v.label, !!v.suggested])).toEqual([
      ["Speaker 1", false],
      ["Speaker 2", false],
    ]);

    const again = meeting(talk([P([1, 0, 0])]));
    const kay = person("Kay");
    store.nameVoice(voicesOf(again)[0]!.id, { member: member(kay) });
    store.saveTranscript("live", again, talk([P([1, 0.01, 0])]));
    expect(voicesOf(again)[0]).toMatchObject({ memberId: kay, name: "Kay" });
    expect(!!voicesOf(again)[0]!.suggested).toBe(true);
    expect(printRows()).toBe(1);
  });
});
