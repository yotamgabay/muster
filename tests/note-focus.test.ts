import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { removeNote } from "@/app/people/[id]/actions";
import { Notes } from "@/app/people/[id]/notes";
import type { Note } from "@/lib/types";

// As in task-focus.test.ts there is no DOM: Notes is called, its Delete buttons are called by hand, and a stub document
// holds the rows' tick boxes and the New note field. Layout effects are kept, so a test can run their cleanups as React does.
type Effect = () => (() => void) | undefined;
type DeleteProps = { busy: boolean; onDelete: () => void };
type Out = ReactElement<{
  disabled?: boolean;
  "aria-disabled"?: boolean;
  onClick?: (e: { currentTarget: unknown }) => void;
  onBlur?: (e: { currentTarget: unknown }) => void;
}>;

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as Effect[], busy: false }));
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
  useTransition: () => [hooks.busy, (job: () => unknown) => job()],
}));
vi.mock("@/app/people/[id]/actions", () => ({
  createNote: vi.fn(),
  removeNote: vi.fn(async () => ({ ok: true })),
  tickNote: vi.fn(),
}));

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

/** A tick box or the New note field, with only what the stub document reads from it. */
type Box = { focus: ReturnType<typeof vi.fn>; isConnected: boolean };
/** A list row: its tick box, and the rows beside it. */
type Li = {
  box: Box;
  nextElementSibling: Li | null;
  previousElementSibling: Li | null;
  querySelector: () => Box;
};
/** The Delete button, with only what its click and blur read from it. */
type Button = { closest: (selector: string) => Li | null };

type Page = {
  body: object;
  activeElement: object;
  field: Box;
  getElementById: (id: string) => Box | null;
};
let page: Page;
beforeEach(() => {
  const body = {};
  page = {
    body,
    activeElement: body,
    field: { focus: vi.fn(), isConnected: true },
    getElementById: (id) => (id === "note" ? page.field : null),
  };
  vi.stubGlobal("document", page);
  hooks.busy = false;
  vi.mocked(removeNote).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** `count` rows in a list, each with its tick box, linked to the rows beside it. */
function makeRows(count: number): Li[] {
  const rows: Li[] = Array.from({ length: count }, () => {
    const box: Box = { focus: vi.fn(), isConnected: true };
    return { box, nextElementSibling: null, previousElementSibling: null, querySelector: () => box };
  });
  rows.forEach((row, i) => {
    row.nextElementSibling = rows[i + 1] ?? null;
    row.previousElementSibling = rows[i - 1] ?? null;
  });
  return rows;
}

/** The Delete button of a row, as the stub document hands it to its click and blur. */
function button(row: Li): Button {
  return { closest: (selector) => (selector === "li" ? row : null) };
}

function noteOf(id: number, done = true): Note {
  return { id, memberId: 1, day: "2026-12-28", text: `Note ${id}`, done };
}

/** Every Delete button Notes draws, in row order. */
function deletes(node: unknown): ReactElement<DeleteProps>[] {
  if (Array.isArray(node)) return node.flatMap(deletes);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const el = node as ReactElement<DeleteProps & { children?: unknown }>;
  const own = typeof el.type === "function" && el.type.name === "DeleteNote" ? [el as ReactElement<DeleteProps>] : [];
  return [...own, ...deletes(el.props.children)];
}

/** Notes drawn with these notes, with the Delete button of row `index`. */
function deleteAt(notes: Note[], index: number): ReactElement<DeleteProps> {
  const { out } = render(() => Notes({ memberId: 1, notes, mode: "live" }));
  const found = deletes(out)[index];
  if (found === undefined) throw new Error(`Notes renders no Delete for row ${index}`);
  return found;
}

/** Calls a Delete button by hand with its props, as Notes drew them. */
function callDelete(control: ReactElement<DeleteProps>) {
  const Control = control.type as unknown as (props: DeleteProps) => Out;
  return render(() => Control({ ...control.props }));
}

it("while saving, Delete stays focusable and pressing it starts no delete", () => {
  hooks.busy = true;
  const { out } = callDelete(deleteAt([noteOf(1)], 0));
  expect(out.props.disabled).toBeUndefined();
  expect(out.props["aria-disabled"]).toBe(true);
  out.props.onClick?.({ currentTarget: button(makeRows(1)[0] as Li) });
  expect(removeNote).not.toHaveBeenCalled();
});

it.each<{ count: number; pressed: number; target: number | "field"; goes: string }>([
  { count: 3, pressed: 1, target: 2, goes: "the next row's tick box" },
  { count: 2, pressed: 1, target: 0, goes: "the previous row's tick box" },
  { count: 1, pressed: 0, target: "field", goes: "the New note field" },
])("after a delete, focus goes to $goes once the row is gone", async ({ count, pressed, target }) => {
  const rows = makeRows(count);
  const row = rows[pressed] as Li;
  const notes = Array.from({ length: count }, (_, i) => noteOf(i + 1));
  const { out, effects } = callDelete(deleteAt(notes, pressed));
  out.props.onClick?.({ currentTarget: button(row) });
  // The save takes the row away, with focus left on the body.
  page.activeElement = page.body;
  unmount(effects);
  await Promise.resolve();
  const expected = target === "field" ? page.field : (rows[target] as Li).box;
  expect(expected.focus).toHaveBeenCalledTimes(1);
  for (const other of [...rows.map((r) => r.box), page.field]) {
    if (other !== expected) expect(other.focus).not.toHaveBeenCalled();
  }
});

it("after focus left the Delete button before the row went, nothing takes it back", async () => {
  const rows = makeRows(2);
  const btn = button(rows[0] as Li);
  const { out, effects } = callDelete(deleteAt([noteOf(1), noteOf(2)], 0));
  out.props.onClick?.({ currentTarget: btn });
  // Focus moves to another control, then the row goes with focus on the body.
  page.activeElement = {};
  out.props.onBlur?.({ currentTarget: btn });
  page.activeElement = page.body;
  unmount(effects);
  await Promise.resolve();
  expect((rows[1] as Li).box.focus).not.toHaveBeenCalled();
  expect(page.field.focus).not.toHaveBeenCalled();
});
