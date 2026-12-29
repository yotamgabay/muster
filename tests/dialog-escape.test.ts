import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { Dialog } from "@/components/dialog";

// There is no DOM here, so Dialog is called by hand and the keyboard handler of its <dialog> is run below.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (value: unknown) => ({ current: value }),
  useEffect: () => {},
  useId: () => "dialog-title",
}));
// The words come from a context that a hand-called component cannot read: English, as the default, is used.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});

type Props = {
  onKeyDown: (e: unknown) => void;
  ref: { current: unknown };
};

it("leaves Escape to an open info note inside the dialog, and closes the dialog otherwise", () => {
  const dialog = Dialog({ open: true, onClose: () => {}, title: "About this answer" }) as ReactElement<Props>;
  const close = vi.fn();
  dialog.props.ref.current = { close };

  const pressEscape = (openNote: unknown) => {
    const preventDefault = vi.fn();
    const currentTarget = { querySelector: vi.fn(() => openNote) };
    dialog.props.onKeyDown({ key: "Escape", preventDefault, currentTarget });
    return { preventDefault, currentTarget };
  };

  // An open note above the dialog takes the Escape: the dialog neither cancels it nor closes.
  const note = pressEscape({});
  expect(note.currentTarget.querySelector).toHaveBeenCalledWith(":popover-open");
  expect(note.preventDefault).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();

  // With no note open, Escape closes the dialog as before.
  const plain = pressEscape(null);
  expect(plain.preventDefault).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});
