"use client";
import { type ReactNode, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Button } from "@/components/ui";

/**
 * A header button that opens its children in a dialog. Server pages pass the content as children.
 * Children exist only while it is open, unless `keepMounted` keeps them, so state survives closing.
 */
export function DialogButton({
  label,
  title,
  mark,
  variant = "center",
  keepMounted = false,
  children,
}: {
  label: string;
  title: string;
  mark?: ReactNode;
  variant?: "center" | "wide" | "drawer";
  keepMounted?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>{label}</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        mark={mark}
        variant={variant}
        keepMounted={keepMounted}
      >
        {children}
      </Dialog>
    </>
  );
}
