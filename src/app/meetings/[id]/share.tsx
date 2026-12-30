"use client";
import { useState } from "react";
import { useStrings } from "@/components/strings";
import { Button } from "@/components/ui";

/** Copy puts the Markdown and the HTML on the clipboard, so chat and mail paste it formatted. */
export function Share({ markdown, html }: { markdown: string; html: string }) {
  const t = useStrings().review;
  const [copy, setCopy] = useState<"share" | "copied" | "noCopy">("share");
  const copyAll = async () => {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([markdown], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
      setCopy("copied");
    } catch {
      // Some browsers refuse rich text, or have no ClipboardItem at all; plain text still works.
      try {
        await navigator.clipboard.writeText(markdown);
        setCopy("copied");
      } catch {
        setCopy("noCopy");
      }
    }
  };
  return (
    <Button aria-live="polite" onClick={copyAll} className="px-[18px]">
      {t[copy]}
    </Button>
  );
}

/** Saves the summary and the lists as a .md file. */
export function Download({ markdown, file }: { markdown: string; file: string }) {
  const t = useStrings().review;
  const download = () => {
    const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return <Button onClick={download}>{t.download}</Button>;
}
