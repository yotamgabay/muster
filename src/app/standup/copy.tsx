"use client";
import { useState } from "react";
import { Button } from "@/components/ui";

export function CopyButton({ text, label = "Copy as text" }: { text: string; label?: string }) {
  const [state, setState] = useState(label);
  return (
    <Button
      aria-live="polite"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setState("Copied"),
          () => setState("Could not copy"),
        )
      }
    >
      {state}
    </Button>
  );
}
