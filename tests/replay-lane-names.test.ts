// The Replay tab's lane names are gone with it; see timeline.test.ts. This file is to be deleted.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("has no Replay component left on the meeting page", () => {
  const page = readFileSync(new URL("../src/app/meetings/[id]/page.tsx", import.meta.url), "utf8");
  expect(page).not.toContain("./replay");
});
