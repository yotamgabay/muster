import type { RefObject } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ShlomiNotes } from "@/components/monkey";
import { TOUR_EVENT } from "@/lib/ask-panel";
import type { HeadsUp } from "@/lib/headsup";

// There is no DOM here, so the component is called by hand. Its state lives in its own slots, which the mocked hooks reuse.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effects: [] as (() => unknown)[],
  context: {} as Record<string, unknown>,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useContext: () => hooks.context,
  useState: (init: unknown) => {
    const slots = hooks.slots;
    const i = hooks.cursor++;
    if (!(i in slots)) slots[i] = init;
    const set = (v: unknown) => {
      slots[i] = typeof v === "function" ? (v as (prev: unknown) => unknown)(slots[i]) : v;
    };
    return [slots[i], set];
  },
  useRef: (init: unknown) => {
    const slots = hooks.slots;
    const i = hooks.cursor++;
    if (!(i in slots)) slots[i] = { current: init };
    return slots[i];
  },
  useEffect: (effect: () => unknown) => {
    hooks.effects.push(effect);
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/app/meetings/recorder", () => ({ useRecorder: () => ({ id: 0 }) }));

const item = (id: string): HeadsUp => ({
  id,
  kind: "blocked",
  level: 1,
  text: `Item ${id}`,
  action: "Open",
  href: `/items/${id}`,
  shownOn: [],
  stamp: id,
  ref: id,
});

const setMuted = vi.fn();
const onSnooze = vi.fn();
const focus = vi.fn();
const box = { current: { focus } } as unknown as RefObject<HTMLButtonElement>;
const inside = { id: "inside" };
const outside = { id: "outside" };
let activeElement: unknown;

beforeEach(() => {
  hooks.effects.length = 0;
  focus.mockClear();
  activeElement = outside;
  vi.stubGlobal("document", {
    get activeElement() {
      return activeElement;
    },
  });
});

/** Sets the context the hooks read, with Shlomi awake, quiet and with no heads-up unless told otherwise. */
function context(over: Record<string, unknown>) {
  hooks.context = {
    muted: false,
    setMuted,
    party: false,
    moving: false,
    headsUp: null,
    tour: [],
    recording: false,
    onSnooze,
    ...over,
  };
}

/** Renders ShlomiNotes with the given slots (talk, wrap, and anything after), and clears the effects it registers. */
function render(slots: unknown[]) {
  hooks.slots = slots;
  hooks.cursor = 0;
  hooks.effects.length = 0;
  return ShlomiNotes({ box });
}

/** The wrapper's two children: the face button, then the card. */
const kids = (tree: unknown) => (tree as { props: { children: unknown[] } }).props.children;

/**
 * Renders ShlomiNotes with an open card and returns the effect that closes it on its own: the fourth effect, after the
 * aim, tour, and page-change effects. The effect is run by hand, with the card's focus as the test sets it.
 */
function closingEffect(talk: unknown, headsUp: HeadsUp | null, muted: boolean, recording: boolean) {
  context({ muted, headsUp, recording });
  render([talk, { current: { contains: (node: unknown) => node === inside } }]);
  const closing = hooks.effects[3];
  if (closing === undefined) throw new Error("ShlomiNotes renders no closing effect");
  closing();
  return hooks.slots[0];
}

it("focus moves to the box when its heads-up goes and focus was in the card", () => {
  activeElement = inside;
  const talk = { kind: "heads", item: item("a") };
  const after = closingEffect(talk, item("b"), false, false);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(after).toBeNull();
});

it("focus moves to the box when recording starts and focus was in a tour card", () => {
  activeElement = inside;
  const talk = { kind: "tour", items: [item("a"), item("b")], at: 0 };
  const after = closingEffect(talk, null, false, true);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(after).toBeNull();
});

it("focus stays where it is when the card closes and focus was outside it", () => {
  const talk = { kind: "heads", item: item("a") };
  const after = closingEffect(talk, item("b"), false, false);
  expect(focus).not.toHaveBeenCalled();
  expect(after).toBeNull();
});

it("the card stays open, and focus is not moved, while its heads-up is the same and he is not quiet", () => {
  activeElement = inside;
  const talk = { kind: "heads", item: item("a") };
  const after = closingEffect(talk, item("a"), false, false);
  expect(focus).not.toHaveBeenCalled();
  expect(after).toBe(talk);
});

/**
 * Renders ShlomiNotes on "/" with an open card, as if the page had been "/team" before, and returns the effect that runs
 * on a page change: the third effect, after the aim and tour effects.
 */
function pageChangeEffect(talk: unknown) {
  context({});
  render([talk, { current: { contains: (node: unknown) => node === inside } }, { current: "/team" }]);
  const pageChange = hooks.effects[2];
  if (pageChange === undefined) throw new Error("ShlomiNotes renders no page-change effect");
  pageChange();
  return hooks.slots[0];
}

it("focus moves to the box when a page change closes a tour card and focus was in it", () => {
  activeElement = inside;
  const talk = { kind: "tour", items: [item("a"), item("b")], at: 0 };
  const after = pageChangeEffect(talk);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(after).toBeNull();
});

it("focus stays where it is when a page change closes the card and focus was outside it", () => {
  const talk = { kind: "tour", items: [item("a"), item("b")], at: 0 };
  const after = pageChangeEffect(talk);
  expect(focus).not.toHaveBeenCalled();
  expect(after).toBeNull();
});

it("focus moves to the box before Ask Shlomi from a heads-up opens the panel", () => {
  const dispatch = vi.fn();
  vi.stubGlobal("window", { dispatchEvent: dispatch });
  const talk = { kind: "heads", item: item("a") };
  context({ headsUp: item("a") });
  // The root is the wrapper: its second child is the card, whose Ask Shlomi button calls onAsk.
  const tree = render([talk, { current: null }]);
  const card = kids(tree)[1] as { props: { onAsk: () => void } };
  card.props.onAsk();
  expect(focus).toHaveBeenCalledTimes(1);
  const focusedAt = focus.mock.invocationCallOrder[0];
  const askedAt = dispatch.mock.invocationCallOrder[0];
  if (focusedAt === undefined || askedAt === undefined) throw new Error("focus or Ask Shlomi not called");
  expect(focusedAt).toBeLessThan(askedAt);
  expect(hooks.slots[0]).toBeNull();
});

it("focus moves to the box when the face closes a tour with no heads-up", () => {
  const talk = { kind: "tour", items: [item("a"), item("b")], at: 0 };
  context({ headsUp: null });
  const tree = render([talk, { current: null }]);
  const face = kids(tree)[0] as { props: { onClick: () => void } };
  face.props.onClick();
  expect(focus).toHaveBeenCalledTimes(1);
  expect(hooks.slots[0]).toBeNull();
});

it("shows the spark dot on his face, labelled, and no card until it is clicked", () => {
  context({ headsUp: item("a") });
  const tree = render([null, { current: null }]);
  const [face, card] = kids(tree) as [
    { props: { "aria-label": string; "aria-expanded": boolean; children: { props: { className: string } } } },
    unknown,
  ];
  expect(face.props["aria-label"]).toBe("Shlomi, 1 heads-up");
  expect(face.props["aria-expanded"]).toBe(false);
  expect(face.props.children.props.className).toContain("bg-spark");
  expect(card).toBeNull();
});

it("opens the card at the first of up to three items when the tour starts", () => {
  const add = vi.fn();
  vi.stubGlobal("window", { addEventListener: add, removeEventListener: vi.fn() });
  const tour = [item("a"), item("b"), item("c")];
  context({ tour });
  render([null, { current: null }]);
  const tourEffect = hooks.effects[1];
  if (tourEffect === undefined) throw new Error("ShlomiNotes renders no tour effect");
  tourEffect();
  const start = add.mock.calls.find(([type]) => type === TOUR_EVENT)?.[1] as (() => void) | undefined;
  if (start === undefined) throw new Error("the tour event is not listened for");
  start();
  expect(hooks.slots[0]).toEqual({ kind: "tour", items: tour, at: 0 });
});

it("Escape while an Info note is open is left to the browser, so the card stays open and focus does not move", () => {
  const listeners = new Map<string, (e: unknown) => void>();
  let noteOpen = true;
  vi.stubGlobal("document", {
    activeElement: outside,
    addEventListener: (type: string, listener: (e: unknown) => void) => listeners.set(type, listener),
    removeEventListener: vi.fn(),
    querySelector: (selector: string) => (selector === ":popover-open" && noteOpen ? {} : null),
  });
  const talk = { kind: "heads", item: item("a") };
  context({});
  render([talk, { current: null }]);
  const keyEffect = hooks.effects[4];
  if (keyEffect === undefined) throw new Error("ShlomiNotes renders no keydown effect");
  keyEffect();
  const onKey = listeners.get("keydown");
  if (onKey === undefined) throw new Error("the keydown listener is not added");
  const esc = { key: "Escape", ctrlKey: false, metaKey: false, altKey: false };

  onKey(esc);
  expect(hooks.slots[0]).toBe(talk);
  expect(focus).not.toHaveBeenCalled();

  noteOpen = false;
  onKey(esc);
  expect(hooks.slots[0]).toBeNull();
  expect(focus).toHaveBeenCalledTimes(1);
});

it("Escape already used by an input is left alone, so the card stays open and focus does not move", () => {
  const listeners = new Map<string, (e: unknown) => void>();
  vi.stubGlobal("document", {
    activeElement: outside,
    addEventListener: (type: string, listener: (e: unknown) => void) => listeners.set(type, listener),
    removeEventListener: vi.fn(),
    querySelector: () => null,
  });
  const talk = { kind: "heads", item: item("a") };
  context({});
  render([talk, { current: null }]);
  const keyEffect = hooks.effects[4];
  if (keyEffect === undefined) throw new Error("ShlomiNotes renders no keydown effect");
  keyEffect();
  const onKey = listeners.get("keydown");
  if (onKey === undefined) throw new Error("the keydown listener is not added");

  onKey({ key: "Escape", defaultPrevented: true, ctrlKey: false, metaKey: false, altKey: false });
  expect(hooks.slots[0]).toBe(talk);
  expect(focus).not.toHaveBeenCalled();

  onKey({ key: "Escape", defaultPrevented: false, ctrlKey: false, metaKey: false, altKey: false });
  expect(hooks.slots[0]).toBeNull();
  expect(focus).toHaveBeenCalledTimes(1);
});
