import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Points, type Row } from "@/app/meetings/points";

// As in remove-focus.test.ts there is no DOM: Points is called, its tick box and claim button are called by hand, and
// a stub document holds the task controls. Layout effects are kept, so a test can run their cleanups as React does.
type Effect = () => (() => void) | undefined;
type Props = { id: number } & Record<string, unknown>;
type Out = ReactElement<{
  disabled?: boolean;
  "aria-disabled"?: boolean;
  onChange?: (e: { target: { checked: boolean } }) => void;
  onClick?: () => void;
  onBlur?: (e: { currentTarget: unknown }) => void;
}>;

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

/** Calls a component by hand with fresh state, and returns what it renders with its layout effects. */
function render<T>(component: () => T) {
  hooks.slots = [];
  hooks.cursor = 0;
  hooks.effects = [];
  const out = component();
  return { out, effects: hooks.effects };
}

/** Runs what React runs when a control goes: each layout effect's cleanup. */
function unmount(effects: Effect[]) {
  for (const effect of effects) effect()?.();
}

/** A stand-in for an element, with only what the task controls read from it. */
type Fake = {
  focus: ReturnType<typeof vi.fn>;
  dataset: { task?: string };
  closest: (selector: string) => Fake | null;
};
function fake(parts: Partial<Fake> = {}): Fake {
  return { focus: vi.fn(), dataset: {}, closest: () => null, ...parts };
}
/** A task control on the page, as the stub document lists it. */
function task(name: string): Fake {
  return fake({ dataset: { task: name } });
}

type Page = {
  body: Fake;
  activeElement: Fake;
  tasks: Fake[];
  querySelectorAll: () => Fake[];
  querySelector: (selector: string) => Fake | null;
};
let page: Page;
beforeEach(() => {
  const body = fake();
  page = {
    body,
    activeElement: body,
    tasks: [],
    querySelectorAll: () => page.tasks,
    querySelector: (selector) => page.tasks.find((t) => selector === `[data-task="${t.dataset.task}"]`) ?? null,
  };
  vi.stubGlobal("document", page);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function row(id: number, text: string, mine = true): Row {
  return { id, text, who: "", done: false, source: null, mine };
}

function findControl(node: unknown, name: string, id: number): ReactElement<Props> | undefined {
  if (Array.isArray(node)) return node.map((n) => findControl(n, name, id)).find(Boolean);
  if (typeof node !== "object" || node === null || !("props" in node)) return undefined;
  const el = node as ReactElement<Props & { children?: unknown }>;
  if (typeof el.type === "function" && el.type.name === name && el.props.id === id) return el;
  return findControl(el.props.children, name, id);
}

/** The control `name` ("TickBox" or "ClaimButton") of row `id`, as Points returns it for `rows`. */
function controlOf(name: string, id: number, rows: Row[]): ReactElement<Props> {
  const { out } = render(() => Points({ rows, tick: true, remove: false, dir: "ltr", from: "live" }));
  const found = findControl(out, name, id);
  if (found === undefined) throw new Error(`Points renders no ${name} for row ${id}`);
  return found;
}

/** Calls a control by hand with its props, some of them overridden. */
function call(control: ReactElement<Props>, overrides: Partial<Props> = {}) {
  const Control = control.type as unknown as (props: Props) => Out;
  return render(() => Control({ ...control.props, ...overrides }));
}

it("while saving, the tick box and the claim button stay enabled and start no save", () => {
  const onTick = vi.fn();
  const onClaim = vi.fn();
  const box = call(controlOf("TickBox", 1, [row(1, "middle")]), { busy: true, onTick }).out;
  const button = call(controlOf("ClaimButton", 1, [row(1, "middle", false)]), { busy: true, onClaim }).out;
  expect(box.props.disabled).toBeUndefined();
  expect(box.props["aria-disabled"]).toBe(true);
  expect(button.props.disabled).toBeUndefined();
  expect(button.props["aria-disabled"]).toBe(true);
  expect(box.props.onChange).toBeDefined();
  expect(button.props.onClick).toBeDefined();
  box.props.onChange?.({ target: { checked: true } });
  button.props.onClick?.();
  expect(onTick).not.toHaveBeenCalled();
  expect(onClaim).not.toHaveBeenCalled();
});

it("after a claim, focus goes to the same task's control once it is in its new list", async () => {
  const before = task("claim-2");
  page.tasks = [task("claim-1"), before];
  const { out: button, effects } = call(controlOf("ClaimButton", 1, [row(1, "middle", false)]), {
    onClaim: vi.fn(),
  });
  button.props.onClick?.();
  // The save moves the row to another list: the old control goes and a new one with the same task is drawn.
  const moved = task("claim-1");
  page.tasks = [before, moved];
  unmount(effects);
  await Promise.resolve();
  expect(moved.focus).toHaveBeenCalledTimes(1);
  expect(before.focus).not.toHaveBeenCalled();
});

it("after a tick that takes the row away, focus goes to the nearest task control still in the page", async () => {
  const tick1 = task("tick-1");
  const tick3 = task("tick-3");
  page.tasks = [tick1, task("tick-2"), tick3];
  const { out: box, effects } = call(controlOf("TickBox", 2, [row(2, "middle")]), { onTick: vi.fn() });
  box.props.onChange?.({ target: { checked: true } });
  // Only open points are listed, so the ticked row does not come back.
  page.tasks = [tick1, tick3];
  unmount(effects);
  await Promise.resolve();
  expect(tick3.focus).toHaveBeenCalledTimes(1);
  expect(tick1.focus).not.toHaveBeenCalled();
});

it.each([
  { left: "for elsewhere on the page", stays: false, calls: 0 },
  { left: "only with the window", stays: true, calls: 1 },
])("after focus left the control $left, its removal moves focus $calls times", async ({ stays, calls }) => {
  const own = task("tick-2");
  const tick3 = task("tick-3");
  page.tasks = [own, tick3];
  const { out: box, effects } = call(controlOf("TickBox", 2, [row(2, "middle")]), { onTick: vi.fn() });
  box.props.onChange?.({ target: { checked: true } });
  page.activeElement = stays ? own : page.body;
  box.props.onBlur?.({ currentTarget: own });
  // Later the row goes, with focus on the body.
  page.activeElement = page.body;
  page.tasks = [tick3];
  unmount(effects);
  await Promise.resolve();
  expect(tick3.focus).toHaveBeenCalledTimes(calls);
});

it("leaves the focus alone when it is not on the page body", async () => {
  const tick2 = task("tick-2");
  const tick3 = task("tick-3");
  page.tasks = [task("tick-1"), tick2, tick3];
  page.activeElement = fake();
  const { out: box, effects } = call(controlOf("TickBox", 2, [row(2, "middle")]), { onTick: vi.fn() });
  box.props.onChange?.({ target: { checked: true } });
  page.tasks = page.tasks.filter((t) => t !== tick2);
  unmount(effects);
  await Promise.resolve();
  expect(tick3.focus).not.toHaveBeenCalled();
});
