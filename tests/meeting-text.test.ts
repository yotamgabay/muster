import { describe, expect, it } from "vitest";
import { copied, dirOf, drawnAt, places, plainClick, shown, timeLeft, unmarked } from "@/app/meetings/shared";

describe("reading direction", () => {
  it("follows the language of the sentence, not its first word", () => {
    expect(dirOf("ORB-412 מפוצל לשלוש משימות.")).toBe("rtl");
    expect(dirOf("לעשות restart ל-staging אחרי deployment")).toBe("rtl");
    expect(dirOf("Ask נועה about the staging alert before Thursday")).toBe("ltr");
    expect(dirOf("12:30")).toBe("ltr");
    expect(dirOf("")).toBe("ltr");
    expect(dirOf("ה-pull request (ORB-412). Staging נפל")).toBe("rtl");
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
  it("handles long runs of spaces or dots without a Hebrew letter after them quickly", () => {
    for (const text of [`אא. ${" ".repeat(100_000)}a`, `a${".".repeat(100_000)} b אאאא`]) {
      const start = Date.now();
      shown(text);
      expect(Date.now() - start).toBeLessThan(1000);
    }
  });
  it("ends a Hebrew sentence after an English term without a prefix", () => {
    expect(shown("עשינו deploy. Staging נפל")).toBe("עשינו deploy.\u200f Staging נפל");
  });
  it("ends a Hebrew sentence after an English term in brackets", () => {
    expect(shown("ה-pull request (ORB-412). Staging נפל")).toBe(
      "ה-\u2060pull request (ORB-\u2060412).\u200f Staging נפל",
    );
  });
  it("ends a Hebrew sentence before a digit or an opening quote", () => {
    expect(shown("בדקנו את ה-pull request. 2 builds failed")).toBe(
      "בדקנו את ה-\u2060pull request.\u200f \u200e2 builds failed",
    );
    expect(shown('בדקנו את ה-staging. "Then" test')).toBe('בדקנו את ה-\u2060staging.\u200f \u200e"Then" test');
    expect(shown('עשינו deploy. "Then" test נפל')).toBe('עשינו deploy.\u200f \u200e"Then" test נפל');
    expect(shown("עשינו deploy. 2 בדיקות נפלו")).toBe("עשינו deploy.\u200f 2 בדיקות נפלו");
    expect(shown("עשינו deploy. 2 PRs נפלו")).toBe("עשינו deploy.\u200f 2 PRs נפלו");
    expect(shown('עשינו deploy. "staging" נפל שוב')).toBe('עשינו deploy.\u200f "staging" נפל שוב');
    expect(shown('עשינו deploy. "Ship it." ואז הלכנו')).toBe('עשינו deploy.\u200f "Ship it." ואז הלכנו');
    expect(shown('בדקנו את ה-staging. "Done"')).toBe('בדקנו את ה-\u2060staging.\u200f "Done"');
    expect(shown('בדקנו את ה-staging. "staging" and "prod" נפלו')).toBe(
      'בדקנו את ה-\u2060staging.\u200f "staging" and "prod" נפלו',
    );
    expect(shown('בדקנו את ה-staging. "staging" and "prod" - נפלו')).toBe(
      'בדקנו את ה-\u2060staging.\u200f "staging" and "prod" - נפלו',
    );
    expect(shown('בדקנו את ה-staging. "Then" run "test"')).toBe('בדקנו את ה-\u2060staging.\u200f "Then" run "test"');
    expect(shown('בדקנו את ה-staging. "users\' data" נפל')).toBe('בדקנו את ה-\u2060staging.\u200f "users\' data" נפל');
    const text = "בדקנו את ה-pull request. 2 builds failed";
    expect(unmarked(shown(text))).toBe(text);
  });
  it("ends a Hebrew sentence before a bracket, # or @", () => {
    const start = "בדקנו את ה-staging. ";
    const marked = "בדקנו את ה-\u2060staging.\u200f ";
    const opening = [
      "(Then) test",
      "[Then] test",
      "#42 failed",
      "@dana fixed it",
      "(Then) test נפל",
      "#42 failed שוב",
      "@dana אמר",
      // A number or @ just inside a bracket is moved just like one outside it.
      "(2 builds failed) נפל",
      "(#42 failed) נפל",
      "(@dana) אמר",
      "#backend נפל",
      "(#backend) נפל",
    ];
    for (const rest of opening) expect(shown(start + rest)).toBe(`${marked}\u200e${rest}`);
    // A Hebrew sentence that only opens with a bracketed term or a number needs no second mark.
    for (const rest of ["(staging) נפל", "#42 נפל"]) expect(shown(start + rest)).toBe(marked + rest);
  });
  it("leaves an English sentence quoted in Hebrew in its order", () => {
    const quoted = 'הוא אמר "Ship it. Then test." ואז הלכנו';
    expect(shown(quoted)).toBe(quoted);
  });
  it("leaves an English pair in quotes without a closing quote in its order", () => {
    const quoted = 'הוא אמר "Ship it. Then test" ואז הלכנו';
    expect(shown(quoted)).toBe(quoted);
  });
  it("leaves an English pair in single quotes in its order", () => {
    const quoted = "הוא אמר 'Ship it. Then test' ואז הלכנו";
    expect(shown(quoted)).toBe(quoted);
  });
  it("leaves an English pair in Hebrew quote marks in its order", () => {
    const quotes = [
      "הוא אמר ״Ship it. Then test.״ ואז הלכנו",
      "הוא אמר ״Ship it. Then test״ ואז הלכנו",
      "הוא אמר ׳Ship it. Then test׳ ואז הלכנו",
    ];
    for (const quoted of quotes) {
      expect(shown(quoted)).toBe(quoted);
    }
  });
  it("still ends a Hebrew sentence after a Hebrew word with a Hebrew quote mark", () => {
    expect(shown("הדו״ח על deploy. Staging נפל")).toBe("הדו״ח על deploy.\u200f Staging נפל");
  });
  it("leaves an unquoted English pair inside Hebrew in its order", () => {
    const pair = "הוא אמר Ship it. Then test. ואז הלכנו";
    expect(shown(pair)).toBe(pair);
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

describe("ticket keys", () => {
  it("keeps a ticket key on one line", () => {
    expect(shown("המשימה ORB-412 הייתה")).toBe("המשימה ORB-\u2060412 הייתה");
    expect(shown("Close ORB-412 today")).toBe("Close ORB-\u2060412 today");
    expect(shown("סגרנו ב-ORB-412")).toBe("סגרנו ב-\u2060ORB-\u2060412");
    expect(unmarked(shown("המשימה ORB-412 הייתה"))).toBe("המשימה ORB-412 הייתה");
    expect(shown("המשימה MY_APP-412 הייתה")).toBe("המשימה MY_APP-\u2060412 הייתה");
  });
  it("copies a ticket key with no mark inside it", () => {
    expect(copied("המשימה ORB-412 הייתה")).toBe("המשימה ORB-412 הייתה");
    expect(copied("Close ORB-412 today")).toBe("Close ORB-412 today");
    expect(copied("סגרנו ב-ORB-412")).toBe("סגרנו ב-\u2060ORB-412");
    expect(copied("המשימה MY_APP-412 הייתה")).toBe("המשימה MY_APP-412 הייתה");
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

describe("plain clicks", () => {
  const none = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
  it("takes a click with no modifier key", () => {
    expect(plainClick(none)).toBe(true);
  });
  it("leaves a click with any modifier key to the browser", () => {
    expect(plainClick({ ...none, ctrlKey: true })).toBe(false);
    expect(plainClick({ ...none, metaKey: true })).toBe(false);
    expect(plainClick({ ...none, shiftKey: true })).toBe(false);
    expect(plainClick({ ...none, altKey: true })).toBe(false);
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
