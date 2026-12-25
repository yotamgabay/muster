"use client";
import { useState } from "react";
import { Button } from "@/components/ui";

export function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState("Copy as text");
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
