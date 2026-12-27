import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("meeting voices layout", () => {
  it("makes the voice list the container, so rows respond to its width and not the window's", () => {
    expect(read("../src/app/meetings/[id]/voices.tsx")).toContain("@container divide-y");
  });

  it("uses two columns from the list's own xl width", () => {
    expect(read("../src/app/meetings/[id]/voices.tsx")).toContain("@xl:grid-cols-[15rem_minmax(0,1fr)]");
  });

  it("does not switch the rows by the window width", () => {
    expect(read("../src/app/meetings/[id]/voices.tsx")).not.toContain("md:grid-cols-");
  });
});

describe("the owner warning reaches both buttons that transcribe again", () => {
  it("passes the warning to the Change menu button and to the recording panel", () => {
    const page = read("../src/app/meetings/[id]/page.tsx");
    expect(page).toMatch(/<Again[^>]*warn=\{warn\}/);
    expect(page).toMatch(/<RecordingPanel[^>]*warn=\{warn\}/);
    expect(read("../src/app/meetings/[id]/recording.tsx")).toMatch(/<Again\s+rec=\{rec\}\s+warn=\{warn\}/);
  });
});
