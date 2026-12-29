import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { AddPoint } from "@/app/meetings/points";

// There is no DOM here, so AddPoint is called by hand. Its state lives in its own slots, which the mocked hooks reuse.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (init: unknown) => {
    const slots = hooks.slots;
    const i = hooks.cursor++;
    if (!(i in slots)) slots[i] = init;
    const set = (v: unknown) => {
      slots[i] = typeof v === "function" ? (v as (prev: unknown) => unknown)(slots[i]) : v;
    };
    return [slots[i], set];
  },
  useTransition: () => [false, vi.fn()],
}));
vi.mock("@/app/meetings/actions", () => ({ createPoint: vi.fn(), removePoint: vi.fn(), tickPoint: vi.fn() }));
// The words come from a context that a hand-called component cannot read: English, as the default, is used.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});

type Input = { props: { onKeyDown: (e: unknown) => void } };

/** Sets the slots to a fresh state. The first slot is `open`. */
function reset(open: boolean) {
  hooks.slots = [open, "", "", null];
  hooks.cursor = 0;
}

/** Calls AddPoint with the slots as they are now. */
function call() {
  hooks.cursor = 0;
  return AddPoint({ meetingId: 1, kind: "todo", label: "Add a task", dir: "ltr", from: "live" }) as ReactElement;
}

/** The box is open, with nothing typed yet. */
function render() {
  reset(true);
  const tree = call();
  const find = (node: unknown): Input | undefined => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (typeof node !== "object" || node === null || !("props" in node)) return undefined;
    const el = node as { type?: unknown; props: Record<string, unknown> };
    if (el.type === "input") return el as unknown as Input;
    return find(el.props.children);
  };
  const input = find(tree);
  if (input === undefined) throw new Error("AddPoint renders no input");
  return input;
}

it("Escape in the add-a-point box closes it and marks the key as used, and another key does neither", () => {
  const input = render();

  const preventDefault = vi.fn();
  input.props.onKeyDown({ key: "Enter", preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  expect(hooks.slots[0]).toBe(true);

  input.props.onKeyDown({ key: "Escape", preventDefault });
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(hooks.slots[0]).toBe(false);
});

it("the opening button does not take focus when the page first draws", () => {
  reset(false);
  const button = call() as ReactElement<{ autoFocus?: boolean }>;
  expect(button.props.autoFocus).toBeFalsy();
});

it("after Escape, the opening button takes the focus back from the removed input", () => {
  const input = render();
  input.props.onKeyDown({ key: "Escape", preventDefault: vi.fn() });

  // Same slots, so the closed box is drawn again as it would be after Escape.
  const button = call() as ReactElement<{ autoFocus?: boolean }>;
  expect(button.props.autoFocus).toBe(true);
});
