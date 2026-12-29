import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchAwake } from "@/lib/rest";

/** A page: a window and a document that can be hidden, each an EventTarget. */
function page(hidden = false) {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden }) as unknown as Document;
  const show = (on: boolean) => {
    (doc as unknown as { hidden: boolean }).hidden = !on;
    doc.dispatchEvent(new Event("visibilitychange"));
  };
  const touch = () => win.dispatchEvent(new Event("pointermove"));
  return { win, doc, show, touch };
}

describe("watchAwake", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("rests after 30 s without input and wakes on input", () => {
    const { win, doc, touch } = page();
    const changes: boolean[] = [];
    watchAwake(win, doc, (a) => changes.push(a));
    vi.advanceTimersByTime(29_000);
    expect(changes).toEqual([]);
    touch(); // input restarts the 30 s
    vi.advanceTimersByTime(29_000);
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(changes).toEqual([false]);
    touch();
    expect(changes).toEqual([false, true]);
  });

  it("rests at once when hidden and wakes when shown", () => {
    const { win, doc, show, touch } = page();
    const changes: boolean[] = [];
    watchAwake(win, doc, (a) => changes.push(a));
    show(false);
    expect(changes).toEqual([false]);
    touch(); // input while hidden does nothing
    expect(changes).toEqual([false]);
    show(true);
    expect(changes).toEqual([false, true]);
  });

  it("has no pending timer while resting or hidden", () => {
    const { win, doc, show } = page();
    watchAwake(win, doc, () => {});
    vi.advanceTimersByTime(30_000);
    expect(vi.getTimerCount()).toBe(0);
    show(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts awake when the page is shown, without calling back", () => {
    const { win, doc } = page();
    const changes: boolean[] = [];
    const stop = watchAwake(win, doc, (a) => changes.push(a));
    expect(changes).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts resting when the page starts hidden", () => {
    const { win, doc } = page(true);
    expect(vi.getTimerCount()).toBe(0);
    watchAwake(win, doc, () => {});
    expect(vi.getTimerCount()).toBe(0);
  });
});
