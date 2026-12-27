import { describe, expect, it, vi } from "vitest";
import { menuEscape } from "@/components/ask-panel";

/** A keydown Escape, as a plain Event: the test has no DOM. */
const escape = () => {
  const e = new Event("keydown", { cancelable: true });
  Object.defineProperty(e, "key", { value: "Escape" });
  return e;
};

describe("Escape while a chip menu is open", () => {
  it("closes the menu and takes the Escape, even when it did not come from the menu", () => {
    const target = new EventTarget();
    const close = vi.fn();
    target.addEventListener("keydown", menuEscape({ open: true }, close), true);
    const e = escape();
    target.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("leaves the Escape alone when the menu is closed", () => {
    const target = new EventTarget();
    const close = vi.fn();
    target.addEventListener("keydown", menuEscape({ open: false }, close), true);
    const e = escape();
    target.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });
});
