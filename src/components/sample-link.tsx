"use client";
import { useEffect, useState } from "react";
import { plainClick } from "@/app/meetings/shared";
import { Dialog } from "@/components/dialog";
import { SAMPLE_EVENT, SAMPLE_HREF } from "@/lib/sample-link";

/**
 * Sample tickets and pull requests link to SAMPLE_HREF instead of an outside site. A click on one of those
 * links, or the palette, opens this dialog, which says the item is sample data.
 */
export function SampleLinkDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // One listener for the whole page, so a long list of links costs nothing extra.
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest(`a[href="${SAMPLE_HREF}"]`);
      if (!link || !plainClick(e)) return;
      e.preventDefault();
      setOpen(true);
    };
    // Sent by a dialog that is closing: open after it has closed and given focus back to its opener.
    const show = () => setTimeout(() => setOpen(true), 0);
    document.addEventListener("click", click);
    window.addEventListener(SAMPLE_EVENT, show);
    // A middle or modified click opens a new Muster tab with the hash, so the dialog opens there instead.
    if (window.location.hash === SAMPLE_HREF) {
      setOpen(true);
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    return () => {
      document.removeEventListener("click", click);
      window.removeEventListener(SAMPLE_EVENT, show);
    };
  }, []);
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Sample data">
      <p>This ticket or pull request is part of the sample team, so there is nothing to open in Jira or GitHub.</p>
    </Dialog>
  );
}
