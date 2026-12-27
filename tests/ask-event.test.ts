import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("ASK_EVENT detail", () => {
  it("opens Ask Shlomi with the typed text, capped at 500 characters, and empty for a plain event", () => {
    const src = read("../src/components/ask-panel.tsx");
    expect(src).toContain('setText(typeof detail === "string" ? detail.slice(0, 500) : "")');
  });

  it("does not fill the box by itself: the monkey and the Ask item send no text", () => {
    expect(read("../src/components/monkey.tsx")).toContain("new Event(ASK_EVENT)");
    expect(read("../src/components/palette.tsx")).toContain('const detail = it.id === "ask-typed" ? query : ""');
  });
});
