import { afterEach, expect, it, vi } from "vitest";
import { Tabs } from "@/components/tabs";

// There is no DOM here, so the component is called by hand and its tree is searched for the tab button.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("kind=retro") }));

afterEach(() => vi.unstubAllGlobals());

const find = (node: unknown, id: string): { onClick?: () => void } | undefined => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, id);
      if (hit) return hit;
    }
    return undefined;
  }
  if (typeof node !== "object" || node === null || !("props" in node)) return undefined;
  const props = node.props as { id?: unknown; children?: unknown };
  if (props.id === id) return props as { onClick?: () => void };
  return find(props.children, id);
};

it("keeps the other query parameters when a tab is chosen", () => {
  const replaceState = vi.fn();
  vi.stubGlobal("window", { location: { search: "?kind=retro" }, history: { replaceState } });
  const tree = Tabs({
    label: "Meetings",
    tabs: [
      { id: "meetings", label: "Meetings", content: null },
      { id: "open", label: "Open items", content: null },
    ],
  });
  find(tree, "tab-open")!.onClick!();
  expect(replaceState).toHaveBeenCalledWith(null, "", "?kind=retro&tab=open");
});
