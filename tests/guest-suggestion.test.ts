import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

// There is no DOM here, so VoiceName is called by hand, with stubbed hooks, as guest-focus.test.ts does. Its state lives
// in slots, which the mocked hooks reuse. A transition runs at once, so the save is seen as soon as the box is left.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "list",
  useState: (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = init;
    const set = (v: unknown) => {
      hooks.slots[i] = typeof v === "function" ? (v as (prev: unknown) => unknown)(hooks.slots[i]) : v;
    };
    return [hooks.slots[i], set];
  },
  useTransition: () => [false, (run: () => unknown) => void run()],
}));
vi.mock("@/app/meetings/actions", () => ({
  confirmVoice: vi.fn(),
  mergeVoices: vi.fn(),
  removeSuggestion: vi.fn(),
  setVoice: vi.fn(async () => ({ ok: true, message: "" })),
}));
// The words come from a context that a hand-called component cannot read: English, as the default, is used.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});

type Props = Record<string, unknown> & { children?: unknown };

/** Every element in a tree, parents before children. */
function elements(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const el = node as ReactElement<Props>;
  return [el, ...elements(el.props.children)];
}

beforeEach(() => {
  hooks.slots = [];
  hooks.cursor = 0;
});

/** The box for "Someone else…", drawn with the page's guest list, as the page does. */
async function otherBox(guests: { id: number; name: string }[]) {
  const { VoiceName } = await import("@/app/meetings/[id]/voices");
  const voice = { id: 1, label: "Speaker 1", memberId: null, name: "Ron", guestId: null, suggested: false, quotes: [] };
  // The choice starts as "Someone else…", so the box is in the tree.
  hooks.slots = ["other", "other", ""];
  hooks.cursor = 0;
  const out = VoiceName({ voice, team: [], guests, from: "live" });
  const box = elements(out).find((el) => el.props["aria-label"] === "Name for Speaker 1");
  if (box === undefined) throw new Error("The page has no name box");
  return box;
}

/** Leaves the box with `value` typed in. */
function leave(box: ReactElement<Props>, value: string) {
  const onBlur = box.props.onBlur as (e: { target: { value: string; defaultValue: string } }) => void;
  onBlur({ target: { value, defaultValue: String(box.props.defaultValue) } });
}

it("sends the guest's id when a suggested guest is typed into the box", async () => {
  const { setVoice } = await import("@/app/meetings/actions");
  leave(await otherBox([{ id: 7, name: "Gal" }]), "Gal");
  expect(setVoice).toHaveBeenLastCalledWith(1, null, "Gal", "live", 7);
});

it("sends no guest id for a new name", async () => {
  const { setVoice } = await import("@/app/meetings/actions");
  leave(await otherBox([{ id: 7, name: "Gal" }]), "New Person");
  expect(setVoice).toHaveBeenLastCalledWith(1, null, "New Person", "live", null);
});
