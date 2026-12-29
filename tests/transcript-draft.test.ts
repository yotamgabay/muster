import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Recording } from "@/lib/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

const dir = mkdtempSync(join(tmpdir(), "muster-draft-"));
let RecordingPanel: typeof import("@/app/meetings/[id]/recording").RecordingPanel;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  ({ RecordingPanel } = await import("@/app/meetings/[id]/recording"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const working = (stage: string): Recording => ({
  meetingId: 1,
  state: "working",
  people: 2,
  stage,
  share: 0.4,
  message: "",
});

describe("the words shown before the names", () => {
  it("shows the text, marked as names still being worked out, Hebrew included", () => {
    const html = renderToStaticMarkup(
      createElement(RecordingPanel, {
        title: "Sprint review",
        day: "Mon 29 Dec",
        today: "Mon 29 Dec",
        rec: working("voices"),
        seconds: 120,
        from: "live",
        draft: [
          { at: 5, text: "Ship the build on Friday." },
          { at: 9, text: "שלום לכולם" },
        ],
      }),
    );
    expect(html).toContain("Names are still being worked out");
    expect(html).toContain("Ship the build on Friday.");
    expect(html).toContain("שלום לכולם");
    expect(html).toContain("Transcript");
    expect(html).not.toContain("Writing the transcript");
    expect(html).not.toContain("Next, you give each voice a name");
  });

  it("shows the steps as before when there is no draft", () => {
    const html = renderToStaticMarkup(
      createElement(RecordingPanel, {
        title: "Sprint review",
        day: "Mon 29 Dec",
        today: "Mon 29 Dec",
        rec: working("words"),
        seconds: 120,
        from: "live",
      }),
    );
    expect(html).toContain("Writing the transcript");
    expect(html).toContain("Writing down what was said");
    expect(html).not.toContain("Names are still being worked out");
  });
});
