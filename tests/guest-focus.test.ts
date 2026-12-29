import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Guests } from "@/app/settings/guests";
import type { Guest } from "@/lib/meetings/store";

// There is no DOM here, so Guests and GuestRow are called by hand, with a stub document. GuestRow's state lives in slots,
// which the mocked hooks reuse. Layout effects are kept, so a test can run their cleanups the way React does when a row goes.
type Effect = () => (() => void) | undefined;
type Props = Record<string, unknown> & { children?: unknown };

const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effects: [] as Array<() => (() => void) | undefined>,
  pending: false,
  refuse: false,
  ran: [] as string[],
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
  useRef: (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = { current: init };
    return hooks.slots[i];
  },
  useLayoutEffect: (effect: Effect) => {
    hooks.effects.push(effect);
  },
}));
// Called by hand, there is no context to read the words from.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});
vi.mock("@/app/settings/form", () => ({
  Status: () => null,
  useAction: () => ({
    pending: hooks.pending,
    result: null,
    run: (name: string, _action: unknown, after?: (r: { ok: boolean; message: string }) => void) => {
      hooks.ran.push(name);
      if (hooks.refuse) after?.({ ok: false, message: "Not done" });
    },
  }),
}));
vi.mock("@/app/settings/actions", () => ({
  forgetGuest: vi.fn(),
  mergeGuests: vi.fn(),
  renameGuest: vi.fn(),
}));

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

/** A stand-in for an element, with only what the focus code reads from it. */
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

/** Forget is pressed on the row "Middle", with its neighbours and the Guests section around it. */
function scene({ next, prev }: { next: boolean; prev: boolean }) {
  const nextForget = fake();
  const prevForget = fake();
  const summary = fake();
  const details = fake({ querySelector: (sel) => (sel === "summary" ? summary : null) });
  const li = fake({
    nextElementSibling: next ? fake({ querySelector: (sel) => (sel === "[data-forget]" ? nextForget : null) }) : null,
    previousElementSibling: prev
      ? fake({ querySelector: (sel) => (sel === "[data-forget]" ? prevForget : null) })
      : null,
    closest: (sel) => (sel === "details" ? details : null),
  });
  const target = fake({ closest: (sel) => (sel === "li" ? li : sel === "details" ? details : null) });
  return { target, nextForget, prevForget, summary };
}

const guest = (id: number, name: string): Guest => ({ id, name, meetings: 1, voice: false });
const three = [guest(1, "First"), guest(2, "Middle"), guest(3, "Last")];

/** Every element in a tree, parents before children. */
function elements(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const el = node as ReactElement<Props>;
  return [el, ...elements(el.props.children)];
}

function buttonWith(node: unknown, test: (p: Props) => boolean): ReactElement<Props> {
  const found = elements(node).find((el) => test(el.props));
  if (found === undefined) throw new Error("The row has no such button");
  return found;
}
/** Forget, or "Yes, forget" while asking. */
const forgetOf = (node: unknown) => buttonWith(node, (p) => /^(Yes, f|F)orget /.test(String(p["aria-label"])));
const mergeOf = (node: unknown) => buttonWith(node, (p) => p.children === "Merge");
const onClickOf = (el: ReactElement<Props>) => el.props.onClick as (e: { currentTarget: Fake }) => void;

/** The GuestRow element for the row `name`, as Guests returns it. */
function rowElement(guests: Guest[], name: string): ReactElement<Props> {
  const { out } = render(() => Guests({ guests, mode: "live" }));
  const found = elements(out).find(
    (el) => typeof el.type === "function" && el.type.name === "GuestRow" && (el.props.guest as Guest).name === name,
  );
  if (found === undefined) throw new Error(`Guests renders no row for ${name}`);
  return found;
}

/** Draws the row `name` by hand, with its name, merge target and asking state as given. */
function renderRow(guests: Guest[], name: string, { asking = false, into = "" } = {}) {
  const el = rowElement(guests, name);
  const row = el.type as unknown as (props: Props) => unknown;
  return render(() => row(el.props), [name, into, asking]);
}

let page: { body: Fake; activeElement: Fake };
beforeEach(() => {
  const body = fake();
  page = { body, activeElement: body };
  vi.stubGlobal("document", page);
  hooks.pending = false;
  hooks.refuse = false;
  hooks.ran = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps Forget and Merge pressable while an action runs, marked with aria-disabled", () => {
  hooks.pending = true;
  const { out } = renderRow([guest(1, "First"), guest(2, "Middle")], "Middle", { into: "1" });
  for (const button of [forgetOf(out), mergeOf(out)]) {
    expect(button.props.disabled).toBeFalsy();
    expect(button.props["aria-disabled"]).toBe(true);
  }
});

it("ignores a press on Forget or Merge while an action runs", () => {
  hooks.pending = true;
  const s = scene({ next: true, prev: true });
  const confirm = renderRow(three, "Middle", { asking: true }).out;
  onClickOf(forgetOf(confirm))({ currentTarget: s.target });
  const merge = renderRow(three, "Middle", { into: "3" }).out;
  onClickOf(mergeOf(merge))({ currentTarget: s.target });
  expect(hooks.ran).toEqual([]);
});

it("after a confirmed Forget, focus goes to the Forget button of the next row", async () => {
  const s = scene({ next: true, prev: true });
  const { out, effects } = renderRow(three, "Middle", { asking: true });
  onClickOf(forgetOf(out))({ currentTarget: s.target });
  expect(hooks.ran).toEqual(["forget"]);
  unmount(effects);
  await Promise.resolve();
  expect(s.nextForget.focus).toHaveBeenCalledTimes(1);
  expect(s.prevForget.focus).not.toHaveBeenCalled();
});

it("after a Merge, focus goes to the Forget button of the next row", async () => {
  const s = scene({ next: true, prev: true });
  const { out, effects } = renderRow(three, "Middle", { into: "3" });
  onClickOf(mergeOf(out))({ currentTarget: s.target });
  expect(hooks.ran).toEqual(["merge"]);
  unmount(effects);
  await Promise.resolve();
  expect(s.nextForget.focus).toHaveBeenCalledTimes(1);
});

it("with no row below, focus goes to the Forget button of the row above", async () => {
  const s = scene({ next: false, prev: true });
  const { out, effects } = renderRow([guest(1, "First"), guest(2, "Middle")], "Middle", { asking: true });
  onClickOf(forgetOf(out))({ currentTarget: s.target });
  unmount(effects);
  await Promise.resolve();
  expect(s.prevForget.focus).toHaveBeenCalledTimes(1);
  expect(s.summary.focus).not.toHaveBeenCalled();
});

it("with no other row, focus goes to the Guests summary", async () => {
  const s = scene({ next: false, prev: false });
  const { out, effects } = renderRow([guest(2, "Middle")], "Middle", { asking: true });
  onClickOf(forgetOf(out))({ currentTarget: s.target });
  unmount(effects);
  await Promise.resolve();
  expect(s.summary.focus).toHaveBeenCalledTimes(1);
});

it("does not move focus when the action is refused, so a later change of the row leaves it alone", async () => {
  hooks.refuse = true;
  const s = scene({ next: true, prev: true });
  const { out, effects } = renderRow(three, "Middle", { asking: true });
  onClickOf(forgetOf(out))({ currentTarget: s.target });
  unmount(effects);
  await Promise.resolve();
  expect(s.nextForget.focus).not.toHaveBeenCalled();
  expect(s.prevForget.focus).not.toHaveBeenCalled();
});

it("leaves the focus alone when it is not on the page body", async () => {
  page.activeElement = fake();
  const s = scene({ next: true, prev: true });
  const { out, effects } = renderRow(three, "Middle", { asking: true });
  onClickOf(forgetOf(out))({ currentTarget: s.target });
  unmount(effects);
  await Promise.resolve();
  expect(s.nextForget.focus).not.toHaveBeenCalled();
});

it("does not move focus when the row goes without a Forget or Merge, as after a rename", async () => {
  const spy = vi.spyOn(globalThis, "queueMicrotask");
  const { effects } = renderRow(three, "Middle");
  unmount(effects);
  await Promise.resolve();
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
});
