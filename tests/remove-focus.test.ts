import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Points, type Row } from "@/app/meetings/points";

// There is no DOM here, so Points and Remove are called by hand, with a stub document. Their state lives in slots, which
// the mocked hooks reuse. Layout effects are kept, so a test can run their cleanups the way React does when a row goes.
type Effect = () => (() => void) | undefined;
type RemoveProps = { text: string; busy: boolean; onRemove: () => void };
type ButtonProps = { onClick: (e: { currentTarget: Fake }) => void };

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as Effect[] }));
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
  useRef: (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = { current: init };
    return hooks.slots[i];
  },
  useLayoutEffect: (effect: Effect) => {
    hooks.effects.push(effect);
  },
  useTransition: () => [false, vi.fn()],
}));
vi.mock("@/app/meetings/actions", () => ({
  claimPoint: vi.fn(),
  createPoint: vi.fn(),
  removePoint: vi.fn(),
  tickPoint: vi.fn(),
}));
// The words come from a context that a hand-called component cannot read: English, as the default, is used.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});

/** Calls a component by hand with fresh state. `preset` fills its first slots, such as `asking` true. */
function render<T>(component: () => T, preset: unknown[] = []) {
  hooks.slots = [...preset];
  hooks.cursor = 0;
  hooks.effects = [];
  const out = component();
  return { out, effects: hooks.effects };
}

/** Runs what React runs when a row goes: each layout effect's cleanup. */
function unmount(effects: Effect[]) {
  for (const effect of effects) effect()?.();
}

/** A stand-in for an element, with only what Remove reads from it. */
type Fake = {
  focus: ReturnType<typeof vi.fn>;
  isConnected: boolean;
  querySelector: (selector: string) => Fake | null;
  closest: (selector: string) => Fake | null;
  nextElementSibling: Fake | null;
  previousElementSibling: Fake | null;
};
function fake(parts: Partial<Fake> = {}): Fake {
  return {
    focus: vi.fn(),
    isConnected: true,
    querySelector: () => null,
    closest: () => null,
    nextElementSibling: null,
    previousElementSibling: null,
    ...parts,
  };
}

/** The row "middle" with its neighbours, inside a group with an add control. */
function scene({ next, prev }: { next: boolean; prev: boolean }) {
  const nextRemove = fake();
  const prevRemove = fake();
  const add = fake();
  const section = fake({ querySelector: (sel) => (sel === "[data-add]" ? add : null) });
  const li = fake({
    nextElementSibling: next ? fake({ querySelector: (sel) => (sel === "[data-remove]" ? nextRemove : null) }) : null,
    previousElementSibling: prev
      ? fake({ querySelector: (sel) => (sel === "[data-remove]" ? prevRemove : null) })
      : null,
    closest: (sel) => (sel === "section" ? section : null),
  });
  const target = fake({ closest: (sel) => (sel === "li" ? li : sel === "section" ? section : null) });
  return { target, nextRemove, prevRemove, add };
}

/** The Remove element of the row "middle", as Points returns it. */
function findRemove(node: unknown): ReactElement<RemoveProps> | undefined {
  if (Array.isArray(node)) return node.map(findRemove).find(Boolean);
  if (typeof node !== "object" || node === null || !("props" in node)) return undefined;
  const el = node as ReactElement<RemoveProps & { children?: unknown }>;
  if (typeof el.type === "function" && el.type.name === "Remove" && el.props.text === "middle") return el;
  return findRemove(el.props.children);
}

/** The Remove element for the row "middle" in a list of rows with the texts `texts`. */
function removeOf(texts: string[]) {
  const rows: Row[] = texts.map((text, id) => ({ id, text, who: "", done: false, source: null }));
  const { out } = render(() => Points({ rows, tick: false, remove: true, dir: "ltr", from: "live" }));
  const element = findRemove(out);
  if (element === undefined) throw new Error("Points renders no Remove for the middle row");
  return element;
}

/** Draws the Remove button, asking or not, with its layout effects. */
function renderRemove(element: ReactElement<RemoveProps>, asking: boolean, onRemove: () => void) {
  const Remove = element.type as unknown as (props: RemoveProps) => ReactElement<ButtonProps>;
  return render(() => Remove({ ...element.props, onRemove }), asking ? [true] : []);
}

/** Confirms the removal of "middle" in the list `texts`, then unmounts the row as React does once it is gone. */
function confirmRemoval(texts: string[]) {
  const at = texts.indexOf("middle");
  const s = scene({ next: at < texts.length - 1, prev: at > 0 });
  const onRemove = vi.fn();
  const { out: button, effects } = renderRemove(removeOf(texts), true, onRemove);
  button.props.onClick({ currentTarget: s.target });
  expect(onRemove).toHaveBeenCalledTimes(1);
  unmount(effects);
  return s;
}

let page: { body: Fake; activeElement: Fake };
beforeEach(() => {
  const body = fake();
  page = { body, activeElement: body };
  vi.stubGlobal("document", page);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("after a confirmed removal, focus goes to the Remove button of the next row", async () => {
  const s = confirmRemoval(["first", "middle", "last"]);
  await Promise.resolve();
  expect(s.nextRemove.focus).toHaveBeenCalledTimes(1);
  expect(s.prevRemove.focus).not.toHaveBeenCalled();
});

it("with no row below, focus goes to the Remove button of the row above", async () => {
  const s = confirmRemoval(["first", "middle"]);
  await Promise.resolve();
  expect(s.prevRemove.focus).toHaveBeenCalledTimes(1);
  expect(s.add.focus).not.toHaveBeenCalled();
});

it("with no other row, focus goes to the add control of the group", async () => {
  const s = confirmRemoval(["middle"]);
  await Promise.resolve();
  expect(s.add.focus).toHaveBeenCalledTimes(1);
});

it("leaves the focus alone when it is not on the page body", async () => {
  page.activeElement = fake();
  const s = confirmRemoval(["first", "middle", "last"]);
  await Promise.resolve();
  expect(s.nextRemove.focus).not.toHaveBeenCalled();
});

it("does not move focus when the row goes without a confirm", async () => {
  const spy = vi.spyOn(globalThis, "queueMicrotask");
  const { effects } = renderRemove(removeOf(["first", "middle", "last"]), false, vi.fn());
  unmount(effects);
  await Promise.resolve();
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
});
