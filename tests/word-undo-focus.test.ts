import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { FixWords } from "@/app/meetings/[id]/words";
import { undoWord } from "@/app/meetings/actions";

// There is no DOM here, so FixWords is called by hand, as word-undo-bar.test.ts does. Its state lives in slots, in this
// order: open, heard, word, error, done. A transition runs its callback at once and keeps the promise, so a test can
// wait for the answer.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  busy: false,
  pending: undefined as Promise<void> | undefined,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = init;
    const set = (v: unknown) => {
      hooks.slots[i] = typeof v === "function" ? (v as (prev: unknown) => unknown)(hooks.slots[i]) : v;
    };
    return [hooks.slots[i], set];
  },
  useEffect: vi.fn(),
  useTransition: () => [
    hooks.busy,
    (cb: () => Promise<void>) => {
      hooks.pending = cb();
    },
  ],
}));
vi.mock("@/app/meetings/actions", () => ({
  fixWord: vi.fn(),
  undoWord: vi.fn(),
}));

type Props = Record<string, unknown> & { onClick?: () => void; children?: unknown };

/** The first element under `node` whose props match, in the order React draws them. */
function find(node: unknown, match: (props: Props) => boolean): ReactElement<Props> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof node !== "object" || node === null || !("props" in node)) return undefined;
  const el = node as ReactElement<Props>;
  if (match(el.props)) return el;
  return find(el.props.children, match);
}

function button(node: unknown, match: (props: Props) => boolean): ReactElement<Props> {
  const found = find(node, match);
  if (found === undefined) throw new Error("No such button in the Undo bar");
  return found;
}

const isClose = (p: Props) => p["aria-label"] === "Close";
const isUndo = (p: Props) => p.type === "button" && p.children === "Undo";

/** Draws FixWords with the given state slots, the way a render does. */
function render(preset: unknown[]) {
  hooks.slots = [...preset];
  hooks.cursor = 0;
  return FixWords({ meetingId: 1, from: "live" }) as ReactElement<{ children: unknown }>;
}

const done = { heard: "a", word: "b", undo: "t" };
// The Meeting tab that is selected: the control just below the bar.
const tab = { focus: vi.fn(() => {}) };

beforeEach(() => {
  hooks.busy = false;
  hooks.pending = undefined;
  tab.focus.mockClear();
  vi.mocked(undoWord).mockReset();
  vi.stubGlobal("document", { querySelector: vi.fn(() => tab) });
});

it("Close moves focus to the selected meeting tab before the bar goes", () => {
  let focusedWhileShown: unknown;
  tab.focus.mockImplementationOnce(() => {
    focusedWhileShown = hooks.slots[4];
  });
  const out = render([false, "", "", "", done]);
  button(out, isClose).props.onClick?.();
  expect(tab.focus).toHaveBeenCalledTimes(1);
  expect(focusedWhileShown).toEqual(done);
  expect(hooks.slots[4]).toBeNull();
});

it("a successful Undo moves focus to the selected meeting tab, after the answer", async () => {
  let answer: (v: { ok: boolean }) => void = () => {};
  vi.mocked(undoWord).mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
  const out = render([false, "", "", "", done]);
  button(out, isUndo).props.onClick?.();
  expect(tab.focus).not.toHaveBeenCalled();
  answer({ ok: true });
  await hooks.pending;
  expect(tab.focus).toHaveBeenCalledTimes(1);
  expect(hooks.slots[4]).toBeNull();
});

it("while an Undo is running, its button is aria-disabled, not disabled, and a press does nothing", () => {
  hooks.busy = true;
  const out = render([false, "", "", "", done]);
  const undo = button(out, isUndo);
  expect(undo.props["aria-disabled"]).toBe(true);
  expect(undo.props.disabled).toBeUndefined();
  undo.props.onClick?.();
  expect(undoWord).not.toHaveBeenCalled();
});

it("a failed Undo keeps the bar and does not move focus", async () => {
  vi.mocked(undoWord).mockResolvedValue({ ok: false, message: "Not saved." } as never);
  const out = render([false, "", "", "", done]);
  button(out, isUndo).props.onClick?.();
  await hooks.pending;
  expect(tab.focus).not.toHaveBeenCalled();
  expect(hooks.slots[4]).toEqual(done);
});
