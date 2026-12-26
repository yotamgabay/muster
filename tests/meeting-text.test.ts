import { describe, expect, it } from "vitest";
import { dirOf, drawnAt, listsOpen, places, shown, timeLeft, unmarked } from "@/app/meetings/shared";

describe("reading direction", () => {
  it("follows the language of the sentence, not its first word", () => {
    expect(dirOf("ORB-412 מפוצל לשלוש משימות.")).toBe("rtl");
    expect(dirOf("לעשות restart ל-staging אחרי deployment")).toBe("rtl");
    expect(dirOf("Ask נועה about the staging alert before Thursday")).toBe("ltr");
    expect(dirOf("12:30")).toBe("ltr");
    expect(dirOf("")).toBe("ltr");
  });
});

describe("full stop in Hebrew", () => {
  it("ends a Hebrew sentence before the English that follows it", () => {
    const sentence = "בדקנו את ה-staging. pull requests חיכו ימים.";
    expect(shown(sentence)).toBe("בדקנו את ה-\u2060staging.\u200f pull requests חיכו ימים.");
    expect(shown(sentence.replace(". ", "! "))).toBe("בדקנו את ה-\u2060staging!\u200f pull requests חיכו ימים.");
    expect(shown(sentence.replace(". ", "? "))).toBe("בדקנו את ה-\u2060staging?\u200f pull requests חיכו ימים.");
  });
  it("ends a Hebrew sentence after an English term of several words", () => {
    expect(shown("בדקנו את ה-pull request. Staging נפל.")).toBe("בדקנו את ה-\u2060pull request.\u200f Staging נפל.");
    expect(shown("בדקנו את ה-pull request... Staging נפל.")).toBe(
      "בדקנו את ה-\u2060pull request...\u200f Staging נפל.",
    );
  });
  it("keeps a Hebrew prefix on the same line as its English term", () => {
    expect(shown("עדכנו את ה-billing ב-API")).toBe("עדכנו את ה-\u2060billing ב-\u2060API");
    expect(shown("עדכנו את ה־billing ב־API")).toBe("עדכנו את ה־\u2060billing ב־\u2060API");
    expect(shown("Ship the new release with the ב-API change next week")).toBe(
      "Ship the new release with the ב-\u2060API change next week",
    );
  });
  it("handles a very long English run after a Hebrew prefix quickly", () => {
    const long = `${"שלום ".repeat(5000)}בדקנו ה-${"a ".repeat(20000)}end. Next`;
    const start = Date.now();
    expect(shown(long)).toContain("end.\u200f Next");
    expect(Date.now() - start).toBeLessThan(1000);
  });
  it("leaves an English sentence quoted in Hebrew in its order", () => {
    const quoted = 'הוא אמר "Ship it. Then test." ואז הלכנו';
    expect(shown(quoted)).toBe(quoted);
  });
  it("leaves a dot inside a word alone", () => {
    expect(shown("עברנו ל-node.js אתמול")).toBe("עברנו ל-\u2060node.js אתמול");
  });
  it("leaves left-to-right text alone", () => {
    const english = "The ה-staging. Pull requests waited for days.";
    expect(shown(english)).toBe("The ה-\u2060staging. Pull requests waited for days.");
  });
  it("keeps the places of the stored text when the marks are added", () => {
    const text = "בדקנו את ה-staging. pull requests חיכו";
    const drawn = shown(text);
    const at = drawnAt(text);
    expect(drawn.slice(at(0), at(text.length))).toBe(drawn);
    expect(drawn.slice(at(text.indexOf("pull")), at(text.indexOf("pull") + 4))).toBe("pull");
    expect(drawn.slice(at(text.indexOf("staging")), at(text.indexOf("staging") + 7))).toBe("staging");
  });
  it("gives back the stored text from shown() text, so copied words still match", () => {
    const text = "בדקנו את ה-staging. pull requests חיכו";
    expect(unmarked(shown(text))).toBe(text);
  });
  it("moves past a mark the stored text already had", () => {
    expect(drawnAt("ab cd", "ab\u200f cd")(3)).toBe(4);
  });
});

describe("finding words", () => {
  it("gives every place, whatever the case, and none for nothing", () => {
    expect(places("Staging fell. STAGING!", "staging")).toEqual([
      [0, 7],
      [14, 21],
    ]);
    expect(places("ה-staging נפל", "נפל")).toEqual([[10, 13]]);
    expect(places("aaaa", "aa")).toHaveLength(2);
    expect(places("text", "")).toEqual([]);
  });
});

describe("listsOpen", () => {
  const base = { summary: "", points: 0, models: 0, running: false };
  it("opens the lists with no summary, no points and no model", () => {
    expect(listsOpen(base)).toBe(true);
  });
  it("keeps them open with no model as points come in", () => {
    expect(listsOpen({ ...base, points: 1 })).toBe(true);
    expect(listsOpen({ ...base, points: 2 })).toBe(true);
  });
  it("keeps them closed when a model exists and there are no points", () => {
    expect(listsOpen({ ...base, models: 1 })).toBe(false);
  });
  it("keeps them closed while a summary is running", () => {
    expect(listsOpen({ ...base, running: true })).toBe(false);
  });
  it("keeps them open once there is a summary or a point, whatever the rest", () => {
    expect(listsOpen({ ...base, summary: "Done", models: 1, running: true })).toBe(true);
    expect(listsOpen({ ...base, points: 3, models: 2 })).toBe(true);
    expect(listsOpen({ ...base, points: 1, running: true })).toBe(true);
  });
});

describe("time left", () => {
  it("waits for enough progress, then goes by the pace so far", () => {
    const first = { at: 0, share: 0.1 };
    expect(timeLeft(first, { at: 5000, share: 0.5 })).toBeNull();
    expect(timeLeft(first, { at: 60_000, share: 0.11 })).toBeNull();
    expect(timeLeft(first, { at: 40_000, share: 0.5 })).toBeCloseTo(50);
  });
});
