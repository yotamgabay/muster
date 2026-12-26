"use client";
import { type ReactNode, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Button } from "@/components/ui";

/** The less-used controls of a meeting, behind one button in the header. */
export function ChangeMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button aria-label="Change this meeting" title="Change this meeting" onClick={() => setOpen(true)}>
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-current">
          <circle cx="3" cy="8" r="1.5" />
          <circle cx="8" cy="8" r="1.5" />
          <circle cx="13" cy="8" r="1.5" />
        </svg>
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Change this meeting">
        {children}
      </Dialog>
    </>
  );
}
