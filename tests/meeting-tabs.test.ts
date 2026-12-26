import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

it("orders the meeting tabs Summary, Tasks, Replay, Transcript", () => {
  const page = read("../src/app/meetings/[id]/page.tsx");
  const at = (id: string) => page.indexOf(`id: "${id}"`);
  expect(at("summary")).toBeGreaterThan(-1);
  expect(at("summary")).toBeLessThan(at("tasks"));
  expect(at("tasks")).toBeLessThan(at("replay"));
  expect(at("replay")).toBeLessThan(at("transcript"));
});

it("opens on Summary, or on Replay when there is no summary yet", () => {
  expect(read("../src/app/meetings/[id]/page.tsx")).toContain(
    'initial={!m.summary && hasReplay ? "replay" : "summary"}',
  );
});
