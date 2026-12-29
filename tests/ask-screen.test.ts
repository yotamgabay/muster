import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatAnswer } from "@/components/ask-chat";
import { AskFrame, periodLabel } from "@/components/ask-panel";
import { MainFrame } from "@/components/main-frame";
import { StringsProvider } from "@/components/strings";
import { DEFAULT_CHIPS, type Response } from "@/lib/ask-panel";
import { addRecent, handOver, RECENT_KEY, type Recent, readRecent, takeHandOver } from "@/lib/ask-recent";
import { summary } from "@/lib/ask-summary";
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
    createElement(StringsProvider, {
      lang,
      children: createElement(AskFrame, {
        recents: [{ id: "a", q: turn.q }],
        selected: "a",
        onPick: () => {},
        children: [
          createElement(ChatAnswer, { key: "answer", turn: { ...turn, sources } }),
          createElement("form", { key: "form" }),
        ],
      }),
    }),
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
