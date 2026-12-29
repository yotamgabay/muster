import { afterEach, expect, it, vi } from "vitest";
import { Find } from "@/app/meetings/[id]/find";

// There is no DOM here, so the component is called by hand and its effects are kept to be run below.
const effects = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (value: unknown) => [value, () => {}],
  useEffect: (effect: () => unknown) => effects.push(effect),
}));

afterEach(() => vi.unstubAllGlobals());

it("takes over a plain click on a line link, and leaves a modified one to the browser", () => {
  let click: (e: unknown) => void = () => {};
  vi.stubGlobal("document", {
    addEventListener: (_: string, listener: typeof click) => (click = listener),
    querySelectorAll: () => [],
    getElementById: () => null,
  });
  vi.stubGlobal("window", { addEventListener: () => {}, setTimeout: () => 0 });
  vi.stubGlobal("history", { replaceState: () => {} });
  vi.stubGlobal("CSS", {});
  Find({ people: [], unchecked: [] });
  effects.at(-1)!(); // the effect that listens for clicks

  const link = { getAttribute: () => "#l3" };
  const prevented = (key?: "ctrlKey" | "metaKey" | "shiftKey" | "altKey") => {
    const preventDefault = vi.fn();
    const keys = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    if (key) keys[key] = true;
    click({ ...keys, target: { closest: () => link }, preventDefault });
    return preventDefault.mock.calls.length > 0;
  };
  expect(prevented()).toBe(true);
  for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"] as const) expect(prevented(key), key).toBe(false);
});
