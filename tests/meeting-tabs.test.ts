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

it("words the Replay summary link by what is left: writing, naming, or getting the summary", () => {
  const page = read("../src/app/meetings/[id]/page.tsx");
  const start = page.indexOf("function replayWording(");
  expect(start).toBeGreaterThan(-1);
  const helper = page.slice(start, page.indexOf("\n}", start));
  const at = (text: string) => helper.indexOf(text);
  expect(at('return "Writing the summary"')).toBeGreaterThan(-1);
  expect(at('return "Writing the summary"')).toBeLessThan(at('return "Name the voices and get the summary"'));
  expect(at('return "Name the voices and get the summary"')).toBeLessThan(at('"Get the summary"'));
});

it("offers no summary while the transcript is being written again", () => {
  // The page is an async server component, so its source is checked here, as the other page tests do.
  const page = read("../src/app/meetings/[id]/page.tsx");
  expect(page).toContain('const writing = rec?.state === "working";');
  expect(page).toContain("running || writing || !lines.length");
  expect(page).toContain("writing && !running");
  expect(page).toContain("The transcript is being written. You can get the summary when it is done.");
  expect(page).toContain("m.summary ? null : writing ? null : replayWording(");
});

it("opens on Summary, or on Replay when there is no summary yet", () => {
  expect(read("../src/app/meetings/[id]/page.tsx")).toContain(
    'initial={!m.summary && hasReplay ? "replay" : "summary"}',
  );
});
