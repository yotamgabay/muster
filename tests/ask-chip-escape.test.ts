import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { AskPanel } from "@/components/ask-panel";

// There is no DOM here, so the components are called by hand and their effects are kept to be run below.
const effects = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (value: unknown) => [value, () => {}],
  useRef: (value: unknown) => ({ current: value }),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => unknown) => effects.push(effect),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/meetings/recorder", async (original) => ({
  ...(await original<typeof import("@/app/meetings/recorder")>()),
  useRecorder: () => ({ id: 0, status: "idle" }),
}));
vi.mock("@/components/shell-context", () => ({ useDemo: () => false }));
vi.mock("@/components/monkey", () => ({ useShlomi: () => ({ tour: [] }), MonkeyArt: () => null }));

afterEach(() => vi.unstubAllGlobals());

type Props = { children?: ReactNode; ref?: { current: unknown } };

/** The first chip menu in what the panel renders. */
function chipMenu(node: ReactNode): ReactElement<Props> | null {
  if (Array.isArray(node)) return node.map(chipMenu).find(Boolean) ?? null;
  if (!isValidElement<Props>(node)) return null;
  if (typeof node.type === "function" && node.type.name === "ChipMenu") return node;
  return chipMenu(node.props.children);
}

it("keeps Escape from the dialog while a chip menu is open, wherever focus is", () => {
  const reach = { historyDays: 30, synced: 30 };
  const menu = chipMenu(AskPanel({ members: [], meetings: [], tickets: [], reach }))!;
  const window = new EventTarget();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {} });
  effects.length = 0;
  const details = (menu.type as (props: Props) => ReactElement<Props>)(menu.props);
  const focus = vi.fn();
  const element = { open: true, contains: () => false, querySelector: () => ({ focus }) };
  details.props.ref!.current = element;
  for (const effect of effects) effect();

  // The key is pressed outside the menu, so only a listener on the window hears it.
  const pressEscape = () => {
    const e = Object.defineProperty(new Event("keydown", { cancelable: true }), "key", { value: "Escape" });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  expect(pressEscape()).toBe(true);
  expect(element.open).toBe(false);
  expect(focus).toHaveBeenCalledTimes(1);
  // With the menu closed, Escape is the dialog's again.
  expect(pressEscape()).toBe(false);
});
