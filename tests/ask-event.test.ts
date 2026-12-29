import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("a question handed to the Ask screen", () => {
  it("is taken when the screen opens and when it is already open", () => {
    const src = read("../src/components/ask-panel.tsx");
    expect(src.match(/const typed = takeHandOver\(\);/g)).toHaveLength(2);
    expect(src).toContain("window.addEventListener(ASK_EVENT, onAsk)");
  });

  it("is asked at once, with no earlier chat, through the latest runText", () => {
    const src = read("../src/components/ask-panel.tsx");
    expect(src).toContain("runAsked.current(typed, [], DEFAULT_CHIPS)");
    expect(src).toContain("runAsked.current = runText;");
  });

  it("is empty for the Ask item: only a typed question sends text", () => {
    const src = read("../src/components/palette.tsx");
    expect(src).toContain('const detail = it.id === "ask-typed" ? query : ""');
    expect(src).toContain("handOver(detail)");
  });
});
