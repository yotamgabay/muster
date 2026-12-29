import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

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

  it("keeps the guest picked from the list when a member has the same name", async () => {
    const actions = await import("@/app/meetings/actions");
    const id = meeting(talk([P([1, 0, 0]), P([0, 1, 0])]));
    const [a, b] = voicesOf(id);
    store.nameVoice(a!.id, { name: "Tal Bar" });
    const guestId = guestNamed("Tal Bar").id;
    person("Tal Bar");
    expect(await actions.setVoice(b!.id, null, "Tal Bar", "live", guestId)).toMatchObject({ ok: true });
    expect(voicesOf(id)[1]).toMatchObject({ memberId: null, guestId, name: "Tal Bar" });
    expect(printRows()).toBe(2);
    expect(store.listGuests()).toHaveLength(1);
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

  it("still suggests a guest after the database is reopened (criterion 1)", async () => {
    const a = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(a)[0]!.id, { name: "Dana Levi" });

    vi.resetModules();
    db = await import("@/lib/db");
    store = await import("@/lib/meetings/store");

    const b = meeting(talk([P([1, 0.1, 0])]));
    expect(voicesOf(b)[0]).toMatchObject({ suggested: 1, name: "Dana Levi", guestId: guestNamed("Dana Levi").id });
  });

  it("learns nothing from a suggestion until it is confirmed (criterion 2)", () => {
    const a = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(a)[0]!.id, { name: "Dana Levi" });
    const b = meeting(talk([P([1, 0.1, 0])]));
    const suggestion = voicesOf(b)[0]!;
    // Only the suggestion's print is left to learn from.
    store.deleteMeeting(a);
    expect(store.listGuests()).toMatchObject([{ voice: false }]);
    const c = meeting(talk([P([1, 0.1, 0])]));
    expect(voicesOf(c)[0]).toMatchObject({ suggested: 0, name: "" });

    store.confirmVoice(suggestion.id);
    const d = meeting(talk([P([1, 0.1, 0])]));
    expect(voicesOf(d)[0]).toMatchObject({ suggested: 1, name: "Dana Levi" });
  });

  it("gives a guest a task with no member id, and renames and merges it (criteria 5-6, 8)", async () => {
    const actions = await import("@/app/meetings/actions");
    const id = meeting(talk([P([1, 0, 0]), P([0, 1, 0])]));
    const [a, b] = voicesOf(id);
    store.nameVoice(a!.id, { name: "Gal" });
    store.nameVoice(b!.id, { name: "Ron" });
    const gal = guestNamed("Gal").id;
    const ron = guestNamed("Ron").id;
    const add = (guestId: unknown, from = "live") =>
      actions.createPoint(id, "todo", "Send notes", null, null, from, guestId);
    const owners = () => store.listPoints(id).map((p) => [p.memberId, p.owner]);

    expect((await add(gal, "demo")).ok).toBe(false);
    expect((await add(999_999)).ok).toBe(false);
    expect((await add("1")).ok).toBe(false);
    expect(owners()).toEqual([]);
    expect((await add(gal)).ok).toBe(true);
    expect(owners()).toEqual([[null, "Gal"]]);

    store.renameGuest(gal, "Gal Oren");
    expect(owners()).toEqual([[null, "Gal Oren"]]);
    store.mergeGuests(gal, ron);
    expect(owners()).toEqual([[null, "Ron"]]);
  });

  it("refuses stale pages and invalid ids in the settings actions (criterion 8)", async () => {
    const settings = await import("@/app/settings/actions");
    const id = meeting(talk([P([1, 0, 0]), P([0, 1, 0])]));
    const [a, b] = voicesOf(id);
    store.nameVoice(a!.id, { name: "Gal" });
    store.nameVoice(b!.id, { name: "Ron" });
    const gal = guestNamed("Gal").id;
    const ron = guestNamed("Ron").id;

    for (const call of [
      settings.renameGuest("demo", gal, "Other"),
      settings.mergeGuests("demo", gal, ron),
      settings.forgetGuest("demo", gal),
      settings.renameGuest("live", "1", "Other"),
      settings.renameGuest("live", gal, "  "),
      settings.renameGuest("live", gal, "x".repeat(81)),
      settings.mergeGuests("live", gal, gal),
      settings.mergeGuests("live", gal, 1.5),
      settings.forgetGuest("live", 0),
    ])
      expect((await call).ok).toBe(false);
    expect(store.listGuests().map((g) => g.name)).toEqual(["Gal", "Ron"]);

    expect((await settings.renameGuest("live", gal, "Gali")).ok).toBe(true);
    expect((await settings.mergeGuests("live", gal, ron)).ok).toBe(true);
    expect((await settings.forgetGuest("live", ron)).ok).toBe(true);
    expect(store.listGuests()).toEqual([]);
  });

  it("marks guests in both pickers, and adds no empty group without them (criterion 8)", async () => {
    const { VoiceName } = await import("@/app/meetings/[id]/voices");
    const { default: Page } = await import("@/app/meetings/[id]/page");
    const { AddPoint } = await import("@/app/meetings/points");
    const voice = { id: 1, label: "Speaker 1", memberId: null, name: "Gal", guestId: 7, suggested: false, quotes: [] };
    const draw = (guests: { id: number; name: string }[]) =>
      renderToStaticMarkup(createElement(VoiceName, { voice, team: [], guests, from: "live" }));
    expect(draw([{ id: 7, name: "Gal" }])).toMatch(/<optgroup label="Guests"><option value="g7" selected="">Gal</);
    expect(draw([])).not.toContain("<optgroup");

    // The task picker is closed until pressed, so what the page hands it is checked, then its source.
    const meetingId = meeting(talk([P([1, 0, 0])]));
    store.nameVoice(voicesOf(meetingId)[0]!.id, { name: "Gal" });
    const other = meeting(talk([P([0, 1, 0])]));
    const page = await Page({ params: Promise.resolve({ id: String(other) }) });
    const offered: { value: string; name: string }[] = [];
    const walk = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return;
      const el = node as { type?: unknown; props?: Record<string, unknown> };
      if (el.type === AddPoint && el.props?.choices) offered.push(...(el.props.choices as typeof offered));
      Object.values(el.props ?? node).forEach(walk);
    };
    walk(page);
    expect(offered).toContainEqual({ value: `g${guestNamed("Gal").id}`, name: "Gal" });
    const source = readFileSync(new URL("../src/app/meetings/points.tsx", import.meta.url), "utf8");
    expect(source).toContain("<optgroup label={words.guests}>");
  });

  it("refuses a guest picked from an old page after a rename or a forget (criterion 8)", async () => {
    const actions = await import("@/app/meetings/actions");
    const id = meeting(talk([P([1, 0, 0]), P([0, 1, 0])]));
    const [a, b] = voicesOf(id);
    store.nameVoice(a!.id, { name: "Gal" });
    const gal = guestNamed("Gal").id;
    const stale = "That guest was renamed or removed. Reload the page.";
    const pick = (name: string) => actions.setVoice(b!.id, null, name, "live", gal);

    store.renameGuest(gal, "Gal Oren");
    expect(await pick("Gal")).toMatchObject({ ok: false, message: stale });
    expect(voicesOf(id)[1]).toMatchObject({ name: "", guestId: null });
    expect(store.listGuests().map((g) => g.name)).toEqual(["Gal Oren"]);

    expect(await pick("Gal Oren")).toMatchObject({ ok: true });
    expect(voicesOf(id)[1]).toMatchObject({ name: "Gal Oren", guestId: gal });
    expect(store.listGuests().map((g) => g.name)).toEqual(["Gal Oren"]);

    const other = meeting(talk([P([0, 0, 1]), P([0, 0, 1])]));
    const [c, d] = voicesOf(other);
    store.nameVoice(c!.id, { name: "Ilan" });
    const ilan = guestNamed("Ilan").id;
    store.forgetGuest(ilan);
    expect(await actions.setVoice(d!.id, null, "Ilan", "live", ilan)).toMatchObject({ ok: false, message: stale });
    expect(voicesOf(other)[1]).toMatchObject({ name: "", guestId: null });
    expect(store.listGuests().map((g) => g.name)).toEqual(["Gal Oren"]);
  });

  it("sends the guest's id when a guest is picked in the voice list", () => {
    const source = readFileSync(new URL("../src/app/meetings/[id]/voices.tsx", import.meta.url), "utf8");
    expect(source).toContain("save(null, guest.name, guest.id, undo)");
  });

  it("refuses an unknown guest id", () => {
    expect(store.renameGuest(-1, "Nobody")).toBe(false);
    expect(store.mergeGuests(-1, -2)).toBe(false);
    expect(store.forgetGuest(-1)).toBe(false);
  });
});
