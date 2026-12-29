import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

it("orders the meeting tabs Summary, Transcript, with no Replay or Tasks tab", () => {
  const page = read("../src/app/meetings/[id]/page.tsx");
  const at = (id: string) => page.indexOf(`id: "${id}"`);
  expect(at("summary")).toBeGreaterThan(-1);
  expect(at("summary")).toBeLessThan(at("transcript"));
  expect(at("replay")).toBe(-1);
  expect(at("tasks")).toBe(-1);
});

it("shows the timeline above the tabs", () => {
  const page = read("../src/app/meetings/[id]/page.tsx");
  expect(page.indexOf("<Timeline")).toBeGreaterThan(-1);
  expect(page.indexOf("<Timeline")).toBeLessThan(page.indexOf('<Tabs label="Meeting"'));
});

it("offers no summary while the transcript is being written again", () => {
  // The page is an async server component, so its source is checked here, as the other page tests do.
  const page = read("../src/app/meetings/[id]/page.tsx");
  expect(page).toContain('const writing = rec?.state === "working";');
  expect(page).toContain("running || writing || !lines.length");
  expect(page).toContain("writing && !running");
  expect(page).toContain("The transcript is being written. You can get the summary when it is done.");
});

it("opens on Summary", () => {
  expect(read("../src/app/meetings/[id]/page.tsx")).toContain('initial="summary"');
});
