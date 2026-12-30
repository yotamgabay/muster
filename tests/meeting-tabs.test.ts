import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { en } from "@/strings/en";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

it("puts the summary's column before the transcript's, with no tabs", () => {
  const page = read("../src/app/meetings/[id]/page.tsx");
  expect(page).toContain("<Columns left={column} right={transcript}");
  expect(page).not.toContain("<Tabs");
});

it("shows the timeline above the columns", () => {
  const page = read("../src/app/meetings/[id]/page.tsx");
  expect(page.indexOf("<Timeline")).toBeGreaterThan(-1);
  expect(page.indexOf("<Timeline")).toBeLessThan(page.indexOf("<Columns"));
});

it("offers no summary while the transcript is being written again", () => {
  // The page is an async server component, so its source is checked here, as the other page tests do.
  const page = read("../src/app/meetings/[id]/page.tsx");
  expect(page).toContain('const writing = rec?.state === "working";');
  expect(page).toContain("running || writing || !lines.length");
  expect(page).toContain("writing && !running");
  expect(page).toContain('<p className="text-dim">{S.transcriptWriting}</p>');
  expect(en.summarise.transcriptWriting).toBe(
    "The transcript is being written. You can get the summary when it is done.",
  );
});
