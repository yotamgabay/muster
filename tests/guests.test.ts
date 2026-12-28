import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Transcript } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "muster-guests-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  // A new data folder starts on the sample data, and the meetings below are saved to the real one.
  db.setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
// Prints and guests are forgotten after each test, so one test's people never match another's.
afterEach(() => {
  store.forgetVoices();
  for (const g of store.listGuests()) store.forgetGuest(g.id);
});

const P = (print: number[], seconds = 20) => ({ print, seconds });
const about = { title: "Sync", day: "2026-01-05", kind: "retro" as const };
const person = (name: string) =>
  db.saveMember({ name, role: "", focus: 100, jiraAccountId: null, githubLogin: null, active: true, groupName: "" });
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
const guestNamed = (name: string) => store.listGuests().find((g) => g.name === name)!;

describe("guests", () => {
  it("suggests a guest by voice in a later meeting, and a suggestion is confirmed by one click (criteria 1-2)", () => {
    const a = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(a)[0]!.id, { name: "Dana Levi" });

    const b = meeting(talk([P([1, 0.1, 0])]));
    const v = voicesOf(b)[0]!;
    expect(v).toMatchObject({ suggested: 1, memberId: null, name: "Dana Levi" });
    expect(v.guestId).toBe(guestNamed("Dana Levi").id);
    expect(store.listGuests()).toMatchObject([{ name: "Dana Levi", meetings: 2, voice: true }]);

    expect(store.confirmVoice(v.id)).toBe(true);
    expect(voicesOf(b)[0]).toMatchObject({ suggested: 0, name: "Dana Levi" });
  });

  it("makes one guest for names that differ only in case or spacing (criterion 3)", () => {
    const id = meeting(talk([P([1, 0, 0]), P([0, 1, 0])]));
    const [a, b] = voicesOf(id);
    store.nameVoice(a!.id, { name: "Dana Levi" });
    store.nameVoice(b!.id, { name: "dana  levi" });
    expect(store.listGuests()).toHaveLength(1);
    expect(voicesOf(id)[1]).toMatchObject({ name: "Dana Levi", guestId: guestNamed("Dana Levi").id });
  });

  it("makes no guest for a team member's name (criterion 3)", () => {
    person("Noor Haddad");
    const id = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(id)[0]!.id, { name: "noor  haddad" });
    expect(store.listGuests()).toHaveLength(0);
    expect(voicesOf(id)[0]).toMatchObject({ memberId: null, guestId: null });
  });

  it("leaves no orphan guest when a typo is corrected (criterion 3)", () => {
    const id = meeting(talk([P([1, 0, 0])]));
    const v = voicesOf(id)[0]!;
    store.nameVoice(v.id, { name: "Ronn Adler" });
    store.nameVoice(v.id, { name: "Ron Adler" });
    expect(store.listGuests().map((g) => g.name)).toEqual(["Ron Adler"]);
  });

  it("keeps guests out of the team list (criterion 5)", () => {
    const before = db.listMembers().length;
    const id = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(id)[0]!.id, { name: "Omer Gal" });
    expect(db.listMembers()).toHaveLength(before);
    expect(store.listGuests()).toHaveLength(1);
  });

  it("renames and merges guests on voices, and merged prints still match (criterion 6)", () => {
    const a = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(a)[0]!.id, { name: "Dnaa Levi" });
    const b = meeting(talk([P([1, 0.1, 0])]));
    store.nameVoice(voicesOf(b)[0]!.id, { name: "Dana Levi" });
    const dnaa = guestNamed("Dnaa Levi");
    const dana = guestNamed("Dana Levi");

    expect(store.renameGuest(dnaa.id, "dana levi")).toBe(false);
    expect(store.renameGuest(dana.id, "DANA levi")).toBe(true);
    expect(voicesOf(b)[0]).toMatchObject({ name: "DANA levi" });

    expect(store.mergeGuests(dnaa.id, dana.id)).toBe(true);
    expect(store.listGuests()).toMatchObject([{ name: "DANA levi", meetings: 2 }]);
    expect(voicesOf(a)[0]).toMatchObject({ guestId: dana.id, name: "DANA levi" });

    const c = meeting(talk([P([1, 0.02, 0])]));
    expect(voicesOf(c)[0]).toMatchObject({ suggested: 1, guestId: dana.id, name: "DANA levi" });
  });

  it("forgets a guest's voice, suggestions and guest, and keeps confirmed names as text (criterion 7)", () => {
    const a = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(a)[0]!.id, { name: "Ilan Peretz" });
    const b = meeting(talk([P([1, 0, 0.05])]));
    expect(voicesOf(b)[0]).toMatchObject({ suggested: 1 });

    expect(store.forgetGuest(guestNamed("Ilan Peretz").id)).toBe(true);
    expect(printRows()).toBe(0);
    expect(voicesOf(a)[0]).toMatchObject({ name: "Ilan Peretz", guestId: null, suggested: 0 });
    expect(voicesOf(b)[0]).toMatchObject({ name: "", guestId: null, suggested: 0 });
    expect(store.listGuests()).toHaveLength(0);

    const c = meeting(talk([P([1, 0, 0])]));
    expect(voicesOf(c)[0]).toMatchObject({ suggested: 0, name: "" });
  });

  it("refuses an unknown guest id", () => {
    expect(store.renameGuest(-1, "Nobody")).toBe(false);
    expect(store.mergeGuests(-1, -2)).toBe(false);
    expect(store.forgetGuest(-1)).toBe(false);
  });
});
