"use client";
import { type ReactNode, useEffect, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Button, Panel } from "@/components/ui";
import type { LastSync } from "./connections";

/**
 * One connection as a compact card. Its button opens the existing form in a dialog.
 * Leave `last` out for a connection that does not sync (LiteLLM).
 */
export function ConnectionCard({
  id,
  name,
  connected,
  last,
  children,
}: {
  id?: string;
  name: string;
  connected: boolean;
  last?: LastSync | null;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // A link such as /settings#llm opens the form straight away, as the page used to show it.
  useEffect(() => {
    if (id && window.location.hash === `#${id}`) setOpen(true);
  }, [id]);
  return (
    <div id={id} className="h-full scroll-mt-8">
      <Panel title={name} note={connected ? "Connected" : "Not connected"} className="h-full">
        {last !== undefined && (
          <p className="mb-4 text-sm break-words text-dim">
            {last ? (
              <>
                Last sync {last.at}
                {last.ok ? "" : <span className="font-medium text-accent">: failed.</span>}
              </>
            ) : (
              "Not synced yet."
            )}
          </p>
        )}
        <Button onClick={() => setOpen(true)}>{connected ? `Manage ${name}` : `Set up ${name}`}</Button>
      </Panel>
      <Dialog open={open} onClose={() => setOpen(false)} title={name} keepMounted>
        {children}
      </Dialog>
    </div>
  );
}
