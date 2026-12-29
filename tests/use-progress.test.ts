import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProgress } from "@/app/meetings/use-progress";

// No DOM here: the effect runs at once and its clean-up is kept, so the test can drive it with fake timers.
const hook = vi.hoisted(() => ({ refresh: vi.fn(), cleanup: undefined as undefined | (() => void) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: hook.refresh }) }));
vi.mock("react", () => ({
  useEffect: (effect: () => (() => void) | undefined) => {
    hook.cleanup = effect() ?? undefined;
  },
}));

function page(hidden = false) {
  const doc = Object.assign(new EventTarget(), { hidden });
  const show = (on: boolean) => {
    doc.hidden = !on;
    doc.dispatchEvent(new Event("visibilitychange"));
  };
  return { doc, show };
}

describe("useProgress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hook.refresh.mockClear();
  });
  afterEach(() => {
    hook.cleanup?.();
    hook.cleanup = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("looks every 5 s while shown, not at all while hidden, and looks at once when shown again", () => {
    const { doc, show } = page();
    vi.stubGlobal("document", doc);
    useProgress(true);

    vi.advanceTimersByTime(5000);
    expect(hook.refresh).toHaveBeenCalledTimes(1);

    show(false);
    vi.advanceTimersByTime(30_000);
    expect(hook.refresh).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    show(true);
    expect(hook.refresh).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("starts nothing while nothing is running", () => {
    vi.stubGlobal("document", page().doc);
    useProgress(false);
    vi.advanceTimersByTime(30_000);
    expect(hook.refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
