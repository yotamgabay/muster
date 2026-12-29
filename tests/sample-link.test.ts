import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { SampleLinkDialog } from "@/components/sample-link";
import { SAMPLE_EVENT, SAMPLE_HREF } from "@/lib/sample-link";

// There is no DOM here, so the component is called by hand and its effects are kept to be run below.
const effects = vi.hoisted(() => [] as (() => unknown)[]);
const setOpen = vi.hoisted(() => vi.fn());
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (value: unknown) => [value, setOpen],
  useEffect: (effect: () => unknown) => effects.push(effect),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  setOpen.mockClear();
  effects.length = 0;
});

/** Renders the component by hand, runs its effect, and hands back the listeners it added. */
function mount(hash = "") {
  let click: (e: unknown) => void = () => {};
  const windowListeners: Record<string, () => void> = {};
  const replaceState = vi.fn();
  vi.stubGlobal("document", {
    addEventListener: (_: string, listener: typeof click) => (click = listener),
    removeEventListener: () => {},
  });
  vi.stubGlobal("window", {
    location: { hash, pathname: "/team", search: "?tab=x" },
    addEventListener: (type: string, listener: () => void) => (windowListeners[type] = listener),
    removeEventListener: () => {},
  });
  vi.stubGlobal("history", { replaceState });
  SampleLinkDialog();
  effects.at(-1)!();
  return { click: (e: unknown) => click(e), windowListeners, replaceState };
}

const sampleLink = { closest: (selector: string) => (selector === `a[href="${SAMPLE_HREF}"]` ? {} : null) };
const otherLink = { closest: () => null };

it("takes over a plain click on a sample link and opens the dialog", () => {
  const { click } = mount();
  const preventDefault = vi.fn();
  click({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: sampleLink, preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(setOpen).toHaveBeenCalledWith(true);
});

it("leaves a modified click on a sample link to the browser, and ignores other links", () => {
  const { click } = mount();
  for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"] as const) {
    const preventDefault = vi.fn();
    const keys = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, [key]: true };
    click({ ...keys, target: sampleLink, preventDefault });
    expect(preventDefault, key).not.toHaveBeenCalled();
  }
  const preventDefault = vi.fn();
  click({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: otherLink, preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  expect(setOpen).not.toHaveBeenCalled();
});

it("opens the dialog a moment after the palette sends the sample event, once the sender has closed", () => {
  vi.useFakeTimers();
  try {
    const { windowListeners } = mount();
    windowListeners[SAMPLE_EVENT]!();
    expect(setOpen).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(setOpen).toHaveBeenCalledWith(true);
  } finally {
    vi.useRealTimers();
  }
});

it("opens the dialog on a page loaded with the sample hash, and removes the hash", () => {
  const { replaceState } = mount(SAMPLE_HREF);
  expect(setOpen).toHaveBeenCalledWith(true);
  expect(replaceState).toHaveBeenCalledWith(null, "", "/team?tab=x");
});

it("stays closed on a page without the sample hash", () => {
  const { replaceState } = mount("#l3");
  expect(setOpen).not.toHaveBeenCalled();
  expect(replaceState).not.toHaveBeenCalled();
});

it("titles the dialog Sample data", () => {
  const source = readFileSync(new URL("../src/components/sample-link.tsx", import.meta.url), "utf8");
  expect(source).toContain('title="Sample data"');
});

it("shows the sample team's GitHub login and Jira name as plain text, not links", () => {
  const page = readFileSync(new URL("../src/app/people/[id]/page.tsx", import.meta.url), "utf8");
  expect(page).toContain("const mode = getMode();");
  expect(page).toContain('const sample = mode === "demo";');
  expect(page).toContain("site && !sample ? (");
  expect(page).toContain(") : sample ? (\n                  member.githubLogin");
});
