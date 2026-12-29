import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "troop-team-words-"));
let ollama: Server;
let asked: string[] = [];
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let settings: typeof import("@/app/settings/actions");
let summary: typeof import("@/lib/meetings/summary");
let words: typeof import("@/lib/meetings/words");

beforeAll(async () => {
  ollama = createServer(async (req, res) => {
    if (req.url === "/model/info") return res.writeHead(404).end("{}");
    let body = "";
    for await (const c of req) body += c;
    const { messages } = JSON.parse(body);
    asked.push(messages[0].content);
    const final = String(messages[1].content).startsWith("Notes:");
    const content = final
      ? { summary: "All in all.", changes: [] }
      : { notes: "Talk.", decisions: [], todos: [], problems: [] };
    res.end(JSON.stringify({ message: { content: JSON.stringify(content) } }));
  });
  await new Promise<void>((ok) => ollama.listen(0, "127.0.0.1", ok));
  process.env.MUSTER_OLLAMA_PORT = String((ollama.address() as AddressInfo).port);
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  settings = await import("@/app/settings/actions");
  summary = await import("@/lib/meetings/summary");
  words = await import("@/lib/meetings/words");
  db.setMode("live");
});
afterAll(() => {
  ollama.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  asked = [];
  for (const w of store.listTeamWords()) store.removeTeamWord(w.id);
});

const T = {
  voices: ["S1"],
  lines: [
    { voice: 0, at: 0, text: "we track it in jira" },
    { voice: 0, at: 5, text: "the pull request is ready" },
  ],
  seconds: 10,
};
const about = { title: "Sprint review", day: "2026-12-01", kind: "planning" as const };
const form = (heard: string, word: string) => {
  const f = new FormData();
  f.set("heard", heard);
  f.set("word", word);
  return f;
};

describe("replaceWords", () => {
  const fix = (text: string, pairs: { heard: string; word: string }[]) => words.replaceWords(text, pairs);
  it("replaces whole words only", () => {
    expect(fix("ב-jira", [{ heard: "jira", word: "Jira" }])).toBe("ב-Jira");
    expect(fix("הjira", [{ heard: "jira", word: "Jira" }])).toBe("הjira");
    expect(fix("my-jira", [{ heard: "jira", word: "Jira" }])).toBe("my-jira");
    expect(fix("jira.io", [{ heard: "jira", word: "Jira" }])).toBe("jira.io");
    expect(fix("jira's board", [{ heard: "jira", word: "Jira" }])).toBe("Jira's board");
    expect(fix("ג'ירה ג", [{ heard: "ג", word: "G" }])).toBe("ג'ירה G");
  });
  it("does not chain, keeps $ literal, and matches spaces loosely", () => {
    expect(
      fix("a", [
        { heard: "a", word: "b" },
        { heard: "b", word: "c" },
      ]),
    ).toBe("b");
    expect(fix("cost", [{ heard: "cost", word: "$&x$1" }])).toBe("$&x$1");
    expect(fix("the big  ci", [{ heard: "big ci", word: "CI" }])).toBe("the CI");
  });
  it("skips empty heard words and leaves text alone with none", () => {
    expect(fix("abc", [{ heard: "  ", word: "x" }])).toBe("abc");
    expect(fix("abc", [])).toBe("abc");
  });
});

describe("tokens", () => {
  it("rejoins to the input and marks what a lead may fix", () => {
    const text = "בדקנו CI ו-GitHub עם k8s, the PROJ-123 וה-e.g צה״ל 2024";
    const out = words.tokens(text, false, []);
    expect(out.map((t) => t.text).join("")).toBe(text);
    const marked = out.filter((t) => t.marked).map((t) => t.text);
    expect(marked).toEqual(["CI", "GitHub", "k8s", "צה״ל"]);
    expect(out.find((t) => t.text === "2024")?.word).toBe(false);
    expect(out.find((t) => t.text === "the")?.marked).toBe(false);
  });
  it("marks English in Hebrew text, but not known words", () => {
    const rtl = words.tokens("בודקים the pull request", true, []);
    expect(rtl.filter((t) => t.word && t.marked).map((t) => t.text)).toEqual(["the", "pull", "request"]);
    const known = words.tokens("GitHub", false, ["github"]);
    expect(known[0]?.marked).toBe(false);
  });
  it("does not mark the words of a known spelling of several words", () => {
    const marks = (text: string, rtl: boolean, known: string[]) =>
      words
        .tokens(text, rtl, known)
        .filter((t) => t.marked)
        .map((t) => t.text);
    expect(marks("בודקים the Pull  request", true, ["pull request"])).toEqual(["the"]);
    expect(marks("we moved to Argo CD", false, ["Argo CD"])).toEqual([]);
    expect(marks("רק pull אחד", true, ["pull request"])).toEqual(["pull"]);
    // As drawn: shown() puts a word joiner after the hyphen.
    expect(marks("עברנו אל GPT-\u20604 Turbo", true, ["GPT-4 Turbo"])).toEqual([]);
  });
});

describe("team words in the store", () => {
  it("starts with no team words in the sample data", () => {
    expect(store.listTeamWords("demo")).toEqual([]);
  });
  it("keeps one entry per heard word, ignoring case, and updates it", () => {
    const id = store.saveTeamWord(null, "gitub", "GitHub");
    expect(store.saveTeamWord(null, "GITUB", "Github")).toBe(id);
    expect(store.listTeamWords()).toEqual([{ id, heard: "gitub", word: "Github" }]);
  });
  it("keeps one entry per correct spelling when nothing is heard", () => {
    const id = store.saveTeamWord(null, "", "jira");
    expect(store.saveTeamWord(null, "", "Jira")).toBe(id);
    expect(store.listTeamWords()).toEqual([{ id, heard: "", word: "Jira" }]);
  });
  it("keeps a case-only fix of the same word when a second mistake for it is saved", () => {
    store.saveTeamWord(null, "jira", "Jira");
    store.saveTeamWord(null, "gira", "Jira");
    expect(
      store
        .listTeamWords()
        .map((w) => w.heard)
        .sort(),
    ).toEqual(["gira", "jira"]);
  });
  it("rewrites entries spelt with the old correct word, and removes an entry heard as the new one", () => {
    const pul = store.saveTeamWord(null, "pul", "PR");
    store.saveTeamWord(null, "pull request", "PR");
    store.saveTeamWord(null, "PR", "pull request");
    const left = store.listTeamWords();
    expect(left.find((w) => w.id === pul)?.word).toBe("pull request");
    expect(left.some((w) => w.heard === "pull request")).toBe(false);
  });
  it("keeps one entry with no heard word when a rewrite would make a second", () => {
    store.saveTeamWord(null, "", "Jra");
    store.saveTeamWord(null, "", "Jira");
    store.saveTeamWord(null, "Jra", "Jira");
    expect(store.listTeamWords().filter((w) => w.heard === "")).toHaveLength(1);
  });
  it("applies known mistakes to new transcript lines", () => {
    store.saveTeamWord(null, "ג'ירה", "Jira");
    const id = store.addMeeting(about, { ...T, lines: [{ voice: 0, at: 0, text: "לקחתי את ג'ירה היום" }] });
    expect(store.listLines(id)[0]?.text).toBe("לקחתי את Jira היום");
    store.saveTranscript("live", id, { ...T, lines: [{ voice: 0, at: 0, text: "ג'ירה שוב" }] });
    expect(store.listLines(id)[0]?.text).toBe("Jira שוב");
  });
});

describe("fixing a word in one meeting", () => {
  it("changes the summary, points and lines of that meeting only, and undo keeps a later hand edit", () => {
    const a = store.addMeeting(about, T);
    const b = store.addMeeting({ ...about, title: "Other" }, T);
    db.db("live").prepare("UPDATE meeting SET summary=? WHERE id=?").run("Track jira work.", a);
    db.db("live").prepare("UPDATE meeting SET summary=? WHERE id=?").run("Track jira work.", b);
    store.addPoint(a, "todo", "Open a jira ticket");
    const token = store.fixWordInMeeting(a, "jira", "Jira");
    expect(token).toMatch(/^[0-9a-f]{24}$/);
    expect(store.getMeeting(a)?.summary).toBe("Track Jira work.");
    expect(store.listPoints(a).map((p) => p.text)).toEqual(["Open a Jira ticket"]);
    expect(store.listLines(a)[0]?.text).toBe("we track it in Jira");
    expect(store.getMeeting(b)?.summary).toBe("Track jira work.");
    expect(store.listLines(b)[0]?.text).toBe("we track it in jira");
    expect(store.listTeamWords()).toEqual([expect.objectContaining({ heard: "jira", word: "Jira" })]);

    db.db("live").prepare("UPDATE meeting SET summary=? WHERE id=?").run("Edited by hand.", a);
    expect(store.undoWordFix(a, token as string)).toBe(true);
    expect(store.getMeeting(a)?.summary).toBe("Edited by hand.");
    expect(store.listPoints(a).map((p) => p.text)).toEqual(["Open a jira ticket"]);
    expect(store.listLines(a)[0]?.text).toBe("we track it in jira");
    expect(store.listTeamWords()).toEqual([]);
    expect(store.undoWordFix(a, token as string)).toBe(false);
  });
  it("says nothing is found when the word is not in the meeting", () => {
    const id = store.addMeeting({ ...about, title: "Empty" }, T);
    expect(store.fixWordInMeeting(id, "zebra", "Zebra")).toBeNull();
    expect(store.listTeamWords()).toEqual([]);
  });
});

describe("the actions", () => {
  it("reject bad input, another data set, and a summary being written", async () => {
    const id = store.addMeeting({ ...about, title: "Checks" }, T);
    expect((await actions.fixWord(id, "jira", "Jira", "demo")).ok).toBe(false);
    expect((await actions.fixWord(id, "", "Jira", "live")).ok).toBe(false);
    expect((await actions.fixWord(id, "jira", "Ji\nra", "live")).ok).toBe(false);
    expect((await actions.fixWord(id, "jira", "--", "live")).ok).toBe(false);
    expect((await actions.fixWord(id, "jira", "jira", "live")).ok).toBe(false);
    expect((await actions.fixWord(id, "x".repeat(61), "Jira", "live")).ok).toBe(false);
    expect((await actions.fixWord(id + 1000, "jira", "Jira", "live")).ok).toBe(false);
    store.startJob("live", id, 1, true);
    expect((await actions.fixWord(id, "jira", "Jira", "live")).ok).toBe(false);
    store.failJob("live", id, "Stopped.");
    const ok = await actions.fixWord(id, "jira", "Jira", "live");
    expect(ok.ok).toBe(true);
    expect((await actions.undoWord(id, "not-a-token", "demo")).ok).toBe(false);
    expect((await actions.undoWord(id, ok.undo as string, "live")).ok).toBe(true);
  });
  it("checks the same way in Settings", async () => {
    expect((await settings.saveTeamWord("demo", null, form("x", "Jira"))).ok).toBe(false);
    expect((await settings.saveTeamWord("live", null, form("", "Jira"))).ok).toBe(true);
    expect((await settings.saveTeamWord("live", null, form("y", ""))).ok).toBe(false);
    const [w] = store.listTeamWords();
    expect((await settings.removeTeamWord("live", w?.id)).ok).toBe(true);
    expect(store.listTeamWords()).toEqual([]);
  });
});

describe("the summary model", () => {
  const lines = (id: number) => store.listLines(id).map((l) => ({ ...l, who: "S1" }));
  it("is given the correct spellings, and nothing extra when there are none", async () => {
    const id = store.addMeeting(about, T);
    await summary.summarise(
      {
        meetingId: id,
        kind: "planning",
        model: "ollama:small:4b",
        lines: lines(id),
        fix: false,
        terms: [],
        pairs: [],
        people: [],
      },
      true,
    );
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.some((s) => s.includes("Correct spellings"))).toBe(false);

    asked = [];
    store.saveTeamWord(null, "jra", "Jira");
    await summary.summarise(
      {
        meetingId: id,
        kind: "planning",
        model: "ollama:small:4b",
        lines: lines(id),
        fix: false,
        terms: store.listTeamWords().map((w) => w.word),
        pairs: [],
        people: [],
      },
      true,
    );
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((s) => s.includes("Correct spellings of the team's words: Jira. Use these spellings."))).toBe(
      true,
    );
  });
  it("caps the list at 1500 characters, whole entries only", () => {
    const long = Array.from({ length: 300 }, (_, i) => `Term${i}xxxxxxxx`);
    const out = words.withTerms("Base.", long);
    const list = out.slice(out.indexOf(": ") + 2, out.indexOf(". Use these"));
    expect(list.length).toBeLessThanOrEqual(1500);
    expect(list.split(", ").every((t) => long.includes(t))).toBe(true);
    expect(words.withTerms("Base.", [])).toBe("Base.");
  });
});
