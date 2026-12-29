import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { Deleting } from "@/app/meetings/[id]/deleting";
import { removeMeeting } from "@/app/meetings/actions";

// There is no DOM here, so Ask is called by hand. Its state lives in its own slots, which the mocked hooks reuse.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, busy: false }));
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
  useTransition: () => [hooks.busy, (job: () => unknown) => job()],
}));
vi.mock("@/app/meetings/actions", () => ({ removeMeeting: vi.fn(), removeSound: vi.fn() }));
vi.mock("@/app/meetings/recorder", () => ({ useRecorder: () => ({ id: null }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

type Props = { children?: unknown; label?: string; autoFocus?: boolean; onClick?: () => void; [key: string]: unknown };
type El = { type: unknown; props: Props };

/** Every element in the tree, the root included. */
function elements(node: unknown): El[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const el = node as El;
  return [el, ...elements(el.props.children)];
}

/** The Delete meeting question, as Deleting hands it to React. */
function ask(): El {
  const found = elements(Deleting({ meetingId: 1, sound: false, from: "demo" })).find(
    (el) => el.props.label === "Delete meeting",
  );
  if (found === undefined) throw new Error("Deleting renders no Delete meeting");
  return found;
}

/** Calls Ask with the slots as they are now. */
function draw(el: El): ReactElement {
  hooks.cursor = 0;
  return (el.type as (props: Props) => ReactElement)(el.props);
}

/** The button with this text in the drawn tree. */
function button(tree: ReactElement, text: string): El {
  const found = elements(tree).find((el) => el.props.children === text);
  if (found === undefined) throw new Error(`no button ${text}`);
  return found;
}

it("the opening button does not take focus when the page first draws", () => {
  hooks.slots = [];
  const tree = draw(ask());
  expect(button(tree, "Delete meeting").props.autoFocus).toBeFalsy();
});

it("after the opening button is pressed, Keep takes the focus and Delete does not", () => {
  hooks.slots = [];
  button(draw(ask()), "Delete meeting").props.onClick?.();

  const tree = draw(ask());
  expect(button(tree, "Keep").props.autoFocus).toBe(true);
  expect(button(tree, "Delete").props.autoFocus).toBeFalsy();
});

it("after Keep, the opening button takes the focus back from the removed Keep", () => {
  hooks.slots = [];
  button(draw(ask()), "Delete meeting").props.onClick?.();
  button(draw(ask()), "Keep").props.onClick?.();

  const tree = draw(ask());
  expect(button(tree, "Delete meeting").props.autoFocus).toBe(true);
});

it("asking again after a failed delete shows the question, not the old error", async () => {
  hooks.slots = [];
  vi.mocked(removeMeeting).mockResolvedValueOnce({ ok: false, message: "Nope" });
  button(draw(ask()), "Delete meeting").props.onClick?.();
  await button(draw(ask()), "Delete").props.onClick?.();

  const span = (tree: ReactElement) => elements(tree).find((el) => el.type === "span");
  expect(span(draw(ask()))?.props.children).toBe("Nope");

  button(draw(ask()), "Keep").props.onClick?.();
  button(draw(ask()), "Delete meeting").props.onClick?.();
  expect(span(draw(ask()))?.props.children).toBe("Delete the transcript and everything here?");
});

it("while the delete runs, the buttons stay focusable and presses do nothing", () => {
  hooks.slots = [];
  button(draw(ask()), "Delete meeting").props.onClick?.();
  hooks.busy = true;
  try {
    const tree = draw(ask());
    for (const text of ["Delete", "Keep"]) {
      const b = button(tree, text);
      expect(b.props.disabled).toBeFalsy();
      expect(b.props["aria-disabled"]).toBe(true);
    }

    vi.mocked(removeMeeting).mockClear();
    button(tree, "Delete").props.onClick?.();
    expect(removeMeeting).not.toHaveBeenCalled();

    button(draw(ask()), "Keep").props.onClick?.();
    const span = elements(draw(ask())).find((el) => el.type === "span");
    expect(span?.props.children).toBe("Delete the transcript and everything here?");
  } finally {
    hooks.busy = false;
  }
});

it("after the recording is deleted, focus moves to the last button left in the row", () => {
  const last = vi.fn();
  vi.stubGlobal("document", {
    querySelectorAll: () => [{ focus: vi.fn() }, { focus: last }],
  });
  try {
    const found = elements(Deleting({ meetingId: 1, sound: true, from: "demo" })).find(
      (el) => el.props.label === "Delete the recording",
    );
    if (found === undefined) throw new Error("Deleting renders no Delete the recording");
    const after = found.props.after as (() => void) | undefined;
    after?.();
    expect(last).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
