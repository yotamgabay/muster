"use client";
import { useState } from "react";
import { Button, quietLink } from "@/components/ui";

export function CopyButton({
  text,
  label = "Copy as text",
  done = "Copied",
  failed = "Could not copy",
  className,
  quiet = false,
}: {
  text: string;
  label?: string;
  done?: string;
  failed?: string;
  className?: string;
  /** A plain text button with no border, for a secondary place. */
  quiet?: boolean;
}) {
  const [state, setState] = useState(label);
  const onClick = () =>
    navigator.clipboard.writeText(text).then(
      () => setState(done),
      () => setState(failed),
    );
  if (quiet) {
    return (
      <button type="button" aria-live="polite" className={quietLink} onClick={onClick}>
        {state}
      </button>
    );
  }
  return (
    <Button className={className} aria-live="polite" onClick={onClick}>
      {state}
    </Button>
  );
}
