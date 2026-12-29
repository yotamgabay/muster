import { isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UpdatePanel } from "@/components/update";

// There is no DOM here, so the panel is called by hand, as in update-buttons.test.ts. Its words come from Hebrew here.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => unknown)[] }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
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
vi.mock("@/app/meetings/recorder", () => ({ useRecorder: () => ({ status: "idle" }) }));
vi.mock("@/components/strings", async () => {
  const { he } = await import("@/strings/he");
  return { useStrings: () => he };
});

const fetched = vi.hoisted(() => vi.fn());
beforeEach(() => {
  hooks.effects.length = 0;
  fetched.mockReset();
  // Troop is on build 37 and the newest build is 38.
  fetched.mockImplementation(async (url: string) => {
    if (url === "/api/check") return Response.json({ build: 37, latest: 38, failed: null });
    throw new Error("Troop is not running");
  });
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => vi.unstubAllGlobals());

function render(slots: unknown[]): ReactNode {
  hooks.slots = slots;
  hooks.cursor = 0;
  return UpdatePanel();
}

/** The words of the tree, without the insides of the components it draws (their children are kept as props). */
function text(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map((n) => text(n)).join("");
  if (isValidElement<{ children?: unknown }>(node)) return text(node.props.children);
  return "";
}

it("shows the Updates block in Hebrew, with the version and the offer", async () => {
  const slots: unknown[] = [];
  render(slots);
  for (const effect of hooks.effects.splice(0)) effect();
  await new Promise((done) => setTimeout(done, 0));
  const words = text(render(slots));
  expect(words).toContain("עדכונים");
  expect(words).toContain("גרסה 37");
  expect(words).toContain("בדיקת עדכונים");
  expect(words).toContain("גרסה 38 מוכנה.");
  expect(words).not.toContain("Updates");
  expect(words).not.toContain("Version");
  expect(words).not.toContain("Check for updates");
});

it.each([
  ["Could not reach GitHub.", "לא ניתן להגיע ל-GitHub."],
  [
    "Could not check for updates. Check the internet connection, then try again.",
    "לא ניתן לבדוק עדכונים. בדקו את החיבור לאינטרנט, ונסו שוב.",
  ],
  ["GitHub is limiting requests until 14:05.", "GitHub מגביל בקשות עד 14:05."],
])("shows a failed check's reason %j in Hebrew", async (english, hebrew) => {
  fetched.mockImplementation(async (url: string) => {
    if (url === "/api/check")
      return Response.json({ build: 37, latest: null, failed: null, error: english });
    throw new Error("Troop is not running");
  });
  const slots: unknown[] = [];
  render(slots);
  for (const effect of hooks.effects.splice(0)) effect();
  await new Promise((done) => setTimeout(done, 0));
  const words = text(render(slots));
  expect(words).toContain(hebrew);
  expect(words).not.toContain(english);
});
