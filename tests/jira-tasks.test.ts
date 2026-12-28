import { describe, expect, it } from "vitest";
import { fill, similar, toAdf } from "@/lib/tasks";

const base = { title: "Fix login", details: "Users are logged out early", meeting: "Sprint sync", date: "2026-12-28", owner: "Dana" };

describe("fill", () => {
  it("fills the default description template", () => {
    expect(fill("{details}\n\n{meeting}, {date}", base)).toBe("Users are logged out early\n\nSprint sync, 2026-12-28");
  });

  it("drops a blank value with its separator", () => {
    expect(fill("{details}\n\n{meeting}, {date}", { ...base, details: "", date: "" })).toBe("Sprint sync");
  });

  it("keeps unknown placeholders as written", () => {
    expect(fill("{title} {nope}", base)).toBe("Fix login {nope}");
  });

  it("does not fill a placeholder that a value contains", () => {
    expect(fill("{title}", { ...base, title: "{owner}" })).toBe("{owner}");
  });

  it("keeps Hebrew text as it is", () => {
    expect(fill("{title} - {owner}", { ...base, title: "לתקן התחברות", owner: "דנה" })).toBe("לתקן התחברות - דנה");
  });
});

describe("similar", () => {
  const open = [
    { key: "APP-1", summary: "Fix login bug" },
    { key: "APP-2", summary: "Update the docs" },
  ];

  it("flags an open ticket that shares most words", () => {
    expect(similar("Fix login bug on mobile", open)).toBe("APP-1");
  });

  it("does not flag one shared word", () => {
    expect(similar("Fix login", [{ key: "APP-2", summary: "Fix docs" }])).toBe("");
  });

  it("matches Hebrew words with and without a prefix letter", () => {
    expect(similar("התחברות לבדיקה", [{ key: "APP-9", summary: "בדיקה של התחברות" }])).toBe("APP-9");
  });

  it("returns nothing when no open ticket is given", () => {
    expect(similar("Fix login bug", [])).toBe("");
  });
});

describe("toAdf", () => {
  it("makes one paragraph per line and an empty paragraph for a blank line", () => {
    expect(toAdf("a\n\nb")).toEqual({
      type: "doc",
      version: 1,
      content: [
        { type: "paragraph", content: [{ type: "text", text: "a" }] },
        { type: "paragraph", content: [] },
        { type: "paragraph", content: [{ type: "text", text: "b" }] },
      ],
    });
  });

  it("gives an empty document one empty paragraph", () => {
    expect(toAdf("")).toEqual({ type: "doc", version: 1, content: [{ type: "paragraph", content: [] }] });
  });
});
