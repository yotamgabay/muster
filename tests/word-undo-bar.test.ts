import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { FixWords } from "@/app/meetings/[id]/words";

// There is no DOM here, so FixWords is called by hand, as remove-focus.test.ts does. Its state lives in slots, in this
// order: open, heard, word, error, done.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = init;
    return [hooks.slots[i], vi.fn()];
  },
  useEffect: vi.fn(),
  useTransition: () => [false, vi.fn()],
}));
vi.mock("@/app/meetings/actions", () => ({
  fixWord: vi.fn(),
  undoWord: vi.fn(),
}));

it("the Undo bar has no bottom margin, so the page's gap is the only space under it", () => {
  hooks.slots = [false, "", "", "", { heard: "a", word: "b", undo: "t" }];
  hooks.cursor = 0;
  const out = FixWords({ meetingId: 1, from: "live" }) as ReactElement<{
    children: [ReactElement<{ className: string; role: string }>, ReactElement];
  }>;
  const bar = out.props.children[0];
  expect(bar.props.role).toBe("status");
  expect(bar.props.className).not.toMatch(/(^|\s)mb-/);
});
