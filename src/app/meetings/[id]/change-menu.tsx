"use client";
import { type ReactNode, useState } from "react";
import { Dialog } from "@/components/dialog";
import { useStrings } from "@/components/strings";

/** The less-used controls of a meeting, behind one button in the header. */
export function ChangeMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const label = useStrings().review.change;
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
        className="grid size-11 place-items-center rounded-[8px] text-dim hover:bg-sel"
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-current">
          <circle cx="3" cy="8" r="1.5" />
          <circle cx="8" cy="8" r="1.5" />
          <circle cx="13" cy="8" r="1.5" />
        </svg>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Change this meeting" english>
        {children}
      </Dialog>
    </>
  );
}
