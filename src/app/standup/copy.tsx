"use client";
import { useState } from "react";
import { Button } from "@/components/ui";

export function CopyButton({
  text,
  label = "Copy as text",
  done = "Copied",
  failed = "Could not copy",
  className,
}: {
  text: string;
  label?: string;
  done?: string;
  failed?: string;
  className?: string;
}) {
  const [state, setState] = useState(label);
  return (
    <Button
      className={className}
      aria-live="polite"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setState(done),
          () => setState(failed),
        )
      }
    >
      {state}
    </Button>
  );
}
