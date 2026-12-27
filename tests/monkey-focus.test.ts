import { beforeEach, expect, it, vi } from "vitest";
import { Monkey } from "@/components/monkey";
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
  useCallback: (fn: unknown) => fn,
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
const setMood = vi.fn();
const onSnooze = vi.fn();
const focus = vi.fn();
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

/**
 * Renders Monkey with an open bubble and returns the effect that closes it on its own: the fourth effect in Monkey,
 * after the aim, tour and page-change effects. The effect is run by hand, with the bubble's focus as the test sets it.
 */
function closingEffect(talk: unknown, headsUp: HeadsUp | null, muted: boolean, recording: boolean) {
  hooks.context = { muted, setMuted, setMood, mood: "idle", moving: false, headsUp, tour: [], recording, onSnooze };
  hooks.slots = [
    talk, // talk
    false, // below
    null, // antic
    { current: { contains: (node: unknown) => node === inside } }, // wrap
    { current: null }, // lean
    { current: { focus } }, // button
    { current: null }, // flight
    { current: null }, // tilt
    { current: false }, // away
  ];
  hooks.cursor = 0;
  hooks.effects.length = 0;
  Monkey();
  const closing = hooks.effects[3];
  if (closing === undefined) throw new Error("Monkey renders no closing effect");
  closing();
  return hooks.slots[0];
}

it("focus moves to the monkey when its heads-up goes and focus was in the bubble", () => {
  activeElement = inside;
  const talk = { kind: "heads", item: item("a") };
  const after = closingEffect(talk, item("b"), false, false);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(after).toBeNull();
});

it("focus moves to the monkey when recording starts and focus was in a tour bubble", () => {
  activeElement = inside;
  const talk = { kind: "tour", items: [item("a"), item("b")], at: 0 };
  const after = closingEffect(talk, null, false, true);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(after).toBeNull();
});

it("focus stays where it is when the bubble closes and focus was outside it", () => {
  const talk = { kind: "heads", item: item("a") };
  const after = closingEffect(talk, item("b"), false, false);
  expect(focus).not.toHaveBeenCalled();
  expect(after).toBeNull();
});

it("the bubble stays open, and focus is not moved, while its heads-up is the same and he is not quiet", () => {
  activeElement = inside;
  const talk = { kind: "heads", item: item("a") };
  const after = closingEffect(talk, item("a"), false, false);
  expect(focus).not.toHaveBeenCalled();
  expect(after).toBe(talk);
});

/**
 * Renders Monkey on "/" with an open bubble, as if the page had been "/team" before, and returns the effect that runs
 * on a page change: the third effect in Monkey, after the aim and tour effects.
 */
function pageChangeEffect(talk: unknown) {
  hooks.context = {
    muted: false,
    setMuted,
    setMood,
    mood: "idle",
    moving: false,
    headsUp: null,
    tour: [],
    recording: false,
    onSnooze,
  };
  hooks.slots = [
    talk, // talk
    false, // below
    null, // antic
    { current: { contains: (node: unknown) => node === inside } }, // wrap
    { current: null }, // lean
    { current: { focus } }, // button
    { current: null }, // flight
    { current: null }, // tilt
    { current: false }, // away
    { current: "/team" }, // pagePath
  ];
  hooks.cursor = 0;
  hooks.effects.length = 0;
  Monkey();
  const pageChange = hooks.effects[2];
  if (pageChange === undefined) throw new Error("Monkey renders no page-change effect");
  pageChange();
  return hooks.slots[0];
}

it("focus moves to the monkey when a page change closes a tour bubble and focus was in it", () => {
  activeElement = inside;
  const talk = { kind: "tour", items: [item("a"), item("b")], at: 0 };
  const after = pageChangeEffect(talk);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(after).toBeNull();
});

it("focus stays where it is when a page change closes the bubble and focus was outside it", () => {
  const talk = { kind: "tour", items: [item("a"), item("b")], at: 0 };
  const after = pageChangeEffect(talk);
  expect(focus).not.toHaveBeenCalled();
  expect(after).toBeNull();
});

it("focus moves to the monkey before Ask Shlomi from a heads-up opens the panel", () => {
  const dispatch = vi.fn();
  vi.stubGlobal("window", { dispatchEvent: dispatch });
  const talk = { kind: "heads", item: item("a") };
  hooks.context = {
    muted: false,
    setMuted,
    setMood,
    mood: "idle",
    moving: false,
    headsUp: item("a"),
    tour: [],
    recording: false,
    onSnooze,
  };
  hooks.slots = [
    talk, // talk
    false, // below
    null, // antic
    { current: null }, // wrap
    { current: null }, // lean
    { current: { focus } }, // button
    { current: null }, // flight
    { current: null }, // tilt
    { current: false }, // away
  ];
  hooks.cursor = 0;
  // The root is the wrapper: its second child is the bubble, whose Ask Shlomi button calls onAsk.
  const tree = Monkey() as unknown as { props: { children: { props: { onAsk: () => void } }[] } };
  const bubble = tree.props.children[1];
  if (bubble === undefined) throw new Error("bubble not rendered");
  bubble.props.onAsk();
  expect(focus).toHaveBeenCalledTimes(1);
  const focusedAt = focus.mock.invocationCallOrder[0];
  const askedAt = dispatch.mock.invocationCallOrder[0];
  if (focusedAt === undefined || askedAt === undefined) throw new Error("focus or Ask Shlomi not called");
  expect(focusedAt).toBeLessThan(askedAt);
  expect(hooks.slots[0]).toBeNull();
});
