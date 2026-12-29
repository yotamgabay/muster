import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "muster-merge-suggested-"));
let Voices: typeof import("@/app/meetings/[id]/voices").Voices;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  ({ Voices } = await import("@/app/meetings/[id]/voices"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("'Same person as' marks suggested names", () => {
  it("says 'not checked' next to a suggested name, and not next to a confirmed one", () => {
    const row = (id: number, label: string, name: string, suggested: boolean) => ({
      id,
      label,
      memberId: null,
      name,
      suggested,
      quotes: [],
    });
    const html = renderToStaticMarkup(
      Voices({
        voices: [row(1, "Speaker 1", "", false), row(2, "Speaker 2", "Dana", true), row(3, "Speaker 3", "Noor", false)],
        team: [],
        sound: false,
        from: "live",
        word: "not checked",
      }),
    );
    expect(html).toContain(">Speaker 2 · Dana, not checked</option>");
    expect(html).toContain(">Speaker 3 · Noor</option>");
    expect(html).not.toContain("Noor, not checked");
  });
});
