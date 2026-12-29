import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-who-is-who-"));
let Voices: typeof import("@/app/meetings/[id]/voices").Voices;
let names: typeof import("@/app/meetings/[id]/names");
let StringsProvider: typeof import("@/components/strings").StringsProvider;
let en: typeof import("@/strings/en").en;
let he: typeof import("@/strings/he").he;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  ({ Voices } = await import("@/app/meetings/[id]/voices"));
  names = await import("@/app/meetings/[id]/names");
  ({ StringsProvider } = await import("@/components/strings"));
  ({ en } = await import("@/strings/en"));
  ({ he } = await import("@/strings/he"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const row = (id: number, label: string, name: string, suggested: boolean, memberId: number | null = null) => ({
  id,
  label,
  memberId,
  name,
  suggested,
  quotes: [],
});

/** Speaker 1 suggested "Dana", Speaker 2 unnamed, a team member and a guest. */
const voices = () => [row(1, "Speaker 1", "Dana", true), row(2, "Speaker 2", "", false)];
const props = () => ({
  voices: voices(),
  team: [{ id: 1, name: "Noa" }],
  guests: [{ id: 5, name: "Gal" }],
  sound: false,
  from: "live" as const,
  word: "לא נבדק",
});

describe("Who is who box in Hebrew", () => {
  it("shows Hebrew for the box's words, and no English one", () => {
    const html = renderToStaticMarkup(createElement(StringsProvider, { lang: "he" }, Voices(props())));
    for (const text of ["בחירת אדם", "אותו אדם כמו…", "הוצע לפי הקול שלהם", "אישור", "הסרה", "אורחים"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('aria-label="מי זה קול 1?"');
    expect(html).toContain("<bdi>קול 2</bdi>");
    for (const english of [
      "Speaker",
      "Choose a person",
      "Same person as",
      "Confirm",
      "Suggested from their voice",
      "Merge",
    ]) {
      expect(html).not.toContain(english);
    }
  });

  it("keeps the English words with no provider", () => {
    const html = renderToStaticMarkup(Voices(props()));
    expect(html).toContain("Speaker 1");
    expect(html).toContain("Choose a person");
    expect(html).toContain("Same person as…");
    expect(html).toContain("Suggested from their voice");
    expect(html).toContain('aria-label="Who is Speaker 1?"');
  });
});

describe("the box's help line and count", () => {
  it("gives the English text as it was, for every count", () => {
    expect(names.namesHelp(en.whoIsWho, 1, 2)).toBe("1 of 2 voices have a name. Two voices can be the same person.");
    expect(names.namesHelp(en.whoIsWho, 0, 1)).toBe("0 of 1 voice has a name. Two voices can be the same person.");
    expect(names.namesHelp(en.whoIsWho, 2, 0)).toBe("2 of 0 voices have a name. Two voices can be the same person.");
    expect(names.namesHelp(en.whoIsWho, 1, 0)).toBe("1 of 0 voices have a name. Two voices can be the same person.");
    expect(names.namesCount(en.whoIsWho, 2, 0)).toBe("2 voices have no name");
    expect(names.namesCount(en.whoIsWho, 1, 0)).toBe("1 voice has no name");
    expect(names.namesCount(en.whoIsWho, 0, 1)).toBe("1 suggested name to check");
    expect(names.namesCount(en.whoIsWho, 0, 2)).toBe("2 suggested names to check");
  });

  it("gives Hebrew for he", () => {
    expect(names.namesHelp(he.whoIsWho, 1, 2)).toBe("1 מתוך 2 קולות יש להם שם. שני קולות יכולים להיות אותו אדם.");
    expect(names.namesHelp(he.whoIsWho, 0, 1)).toBe("0 מתוך 1 קול יש לו שם. שני קולות יכולים להיות אותו אדם.");
    expect(names.namesCount(he.whoIsWho, 2, 0)).toBe("ל-2 קולות אין שם");
    expect(names.namesCount(he.whoIsWho, 1, 0)).toBe("לקול אחד אין שם");
    expect(names.namesCount(he.whoIsWho, 0, 1)).toBe("שם מוצע אחד לבדיקה");
    expect(names.namesCount(he.whoIsWho, 0, 2)).toBe("2 שמות מוצעים לבדיקה");
  });

  it("names an empty label as an unknown voice in each language", () => {
    expect(names.speakerText("", en.whoIsWho)).toBe("Unknown voice");
    expect(names.speakerText("", he.whoIsWho)).toBe("קול לא מזוהה");
    expect(names.speakerText("Dana's voice", he.whoIsWho)).toBe("Dana's voice");
  });
});
