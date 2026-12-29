import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatAnswer } from "@/components/ask-chat";
import { AskFrame, periodLabel } from "@/components/ask-panel";
import { Explain } from "@/components/explain";
import { MainFrame } from "@/components/main-frame";
import { StringsProvider } from "@/components/strings";
import { DEFAULT_CHIPS, type Response } from "@/lib/ask-panel";
import { addRecent, handOver, RECENT_KEY, type Recent, readRecent, takeHandOver } from "@/lib/ask-recent";
import { summary } from "@/lib/ask-summary";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  usePathname: () => "/ask",
}));

afterEach(() => vi.unstubAllGlobals());

const turn = {
  q: "What is stuck?",
  a: "One ticket is stuck.",
  sources: [{ label: "ORB-1 Login", href: "/meetings/1" }],
  views: [],
};

const screen = (lang: "en" | "he", sources = turn.sources) =>
  renderToStaticMarkup(
    createElement(
      StringsProvider,
      { lang },
      createElement(
        AskFrame,
        { recents: [{ id: "a", q: turn.q }], selected: "a", onPick: () => {} },
        createElement(ChatAnswer, { turn: { ...turn, sources } }),
        createElement("form"),
      ),
    ),
  );

describe("the /ask screen", () => {
  it("has the list column, then header, question, answer, sources and form", () => {
    const html = screen("en");
    const order = [
      "w-[372px]",
      ">Shlomi</h1>",
      'text-xl font-semibold [overflow-wrap:anywhere]">What is stuck?',
      "One ticket is stuck.",
      "Where this comes from",
      "<form",
    ].map((part) => html.indexOf(part));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toMatch(/<a[^>]*href="\/meetings\/1"/);
  });

  it("has no sources heading without sources", () => {
    expect(screen("en", [])).not.toContain("Where this comes from");
  });

  it("is in Hebrew", () => {
    const html = screen("he");
    for (const word of ["שלומי", "תשובות מהפגישות, המשימות והקוד", "מקורות", "שאל את שלומי"]) {
      expect(html).toContain(word);
    }
    expect(he.ask.placeholder).toBe("שאלה על משימה, אדם או החלטה");
    expect(he.ask.submit).toBe("שאל");
    expect(periodLabel("today", he.ask, "he-IL")).toBe("היום");
    const empty: Response = { period: { start: "2026-01-01", end: "2026-01-02" }, parts: [] };
    expect(summary(empty, "team", [], he.ask, "he-IL")).toBe("לא נמצא דבר בתקופה הזו.");
  });

  it("is not forced left to right", () => {
    const html = renderToStaticMarkup(createElement(MainFrame, {}, "x"));
    expect(html).not.toContain("dir=");
    expect(html).not.toContain("lang=");
  });

  it("is where the sidebar row goes, and Ask in a heads-up", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    expect(read("../src/components/palette.tsx")).toContain('href="/ask"');
    expect(read("../src/components/monkey.tsx")).toContain('router.push("/ask")');
  });
});

/** A browser store in memory that refuses anything longer than `room`. */
function store(room = Number.POSITIVE_INFINITY) {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > room) throw new Error("QuotaExceededError");
      kept.set(k, v);
    },
  });
  return kept;
}

const chipsEntry = (n: number): Recent => ({
  id: `${n}`,
  thread: "t",
  q: `q${n}`,
  kind: "chips",
  chips: DEFAULT_CHIPS,
});

describe("sentences in both languages", () => {
  it("says to the team, or to one name, in Hebrew", () => {
    // A team answer passes the team's word as its head (summary.ts), so it reads "לצוות", not "ל-הצוות".
    expect(he.ask.notLinked(he.ask.team, true, he.ask.jiraAccount)).toBe("לצוות אין חשבון Jira מקושר.");
    expect(he.ask.notLinked("דנה", true, he.ask.jiraAccount)).toBe("לדנה אין חשבון Jira מקושר.");
    expect(he.ask.notShown(["דנה", "John"], he.ask.jiraAccount)).toMatch(/^לדנה ול-John אין חשבון Jira מקושר,/);
  });

  it("uses the singular for a count of one in Hebrew", () => {
    expect(he.ask.finishedCount(1)).toBe("אחד הושלם");
    expect(he.ask.finishedCount(2)).toBe("2 הושלמו");
    expect(he.ask.openCount(1)).toBe("אחת פתוחה");
    expect(he.ask.stateCount(1, "blocked")).toBe("אחד חסום");
    expect(he.ask.stateCount(2, "blocked")).toBe("2 חסומים");
    expect(he.ask.reviewLine(1, 1, 0)).toBe("סקירה אחת · הערה אחת · 0 ללא מענה");
    expect(he.ask.quietFor(1)).toBe("שקט יום עבודה אחד");
    expect(he.ask.quietFor(3)).toBe("שקט 3 ימי עבודה");
  });

  it("gives one sorted row its singular adjective in Hebrew, and the English word in English", () => {
    expect(he.ask.sortedOne("הצוות", "longest", "ORB-12", ", 14 ימי עבודה")).toBe(
      "הצוות, הארוך ביותר: ORB-12, 14 ימי עבודה.",
    );
    expect(en.ask.sortedOne("Team", "longest", "ORB-12", ", 14 working days")).toBe(
      "Team: longest ORB-12, 14 working days.",
    );
  });

  it("words the details of a failed answer in the screen's language", () => {
    const text = "Could not reach the server.\n\nAddress: http://127.0.0.1:4747";
    const english = renderToStaticMarkup(createElement(Explain, { text }));
    expect(english).toContain("Details");
    expect(english).toContain("Copy details");
    const hebrew = renderToStaticMarkup(
      createElement(StringsProvider, { lang: "he" }, createElement(Explain, { text })),
    );
    expect(hebrew).toContain(he.ask.details);
    expect(hebrew).toContain(he.update.copyDetails);
    expect(hebrew).not.toContain("Details");
    expect(hebrew).not.toContain("Copy details");
  });
});

describe("recent questions", () => {
  it("keeps the newest 20, first, and live apart from demo", () => {
    store();
    for (let n = 0; n < 25; n++) addRecent(RECENT_KEY.live, chipsEntry(n));
    const list = readRecent(RECENT_KEY.live);
    expect(list).toHaveLength(20);
    expect([list[0]?.q, list[19]?.q]).toEqual(["q24", "q5"]);
    expect(readRecent(RECENT_KEY.demo)).toEqual([]);
  });

  it("reads corrupt storage as empty and skips a malformed entry", () => {
    const kept = store();
    kept.set(RECENT_KEY.live, "{not json");
    expect(readRecent(RECENT_KEY.live)).toEqual([]);
    kept.set(RECENT_KEY.live, JSON.stringify([null, { id: "x" }, { ...chipsEntry(1), chips: {} }, chipsEntry(2)]));
    expect(readRecent(RECENT_KEY.live)).toEqual([chipsEntry(2)]);
  });

  it("drops the oldest until it fits", () => {
    store(JSON.stringify([chipsEntry(3), chipsEntry(2)]).length);
    for (let n = 1; n <= 3; n++) addRecent(RECENT_KEY.live, chipsEntry(n));
    expect(readRecent(RECENT_KEY.live).map((r) => r.q)).toEqual(["q3", "q2"]);
  });

  it("hands a question over once, cut to 500", () => {
    handOver("x".repeat(600));
    expect(takeHandOver()).toHaveLength(500);
    expect(takeHandOver()).toBeNull();
  });
});
