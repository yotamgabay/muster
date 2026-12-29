import { expect, it, vi } from "vitest";
import { takeLineLink } from "@/app/meetings/[id]/find";

it("takes over a plain click on a line link, and leaves a modified one to the browser", () => {
  const link = { getAttribute: () => "#l3" };
  const press = (key?: "ctrlKey" | "metaKey" | "shiftKey" | "altKey") => {
    const preventDefault = vi.fn();
    const reset = vi.fn();
    const go = vi.fn();
    const keys = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    if (key) keys[key] = true;
    takeLineLink({ ...keys, target: { closest: () => link }, preventDefault } as never, reset, go);
    return { prevented: preventDefault.mock.calls.length > 0, reset, go };
  };
  const plain = press();
  expect(plain.prevented).toBe(true);
  // The filters come off, and then the line is opened.
  expect(plain.reset).toHaveBeenCalled();
  expect(plain.go).toHaveBeenCalledWith("#l3");
  for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"] as const) {
    const held = press(key);
    expect([held.prevented, held.go.mock.calls.length], key).toEqual([false, 0]);
  }
});
