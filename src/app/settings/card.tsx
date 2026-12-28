"use client";
import { useSearchParams } from "next/navigation";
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
  note,
  children,
}: {
  id?: string;
  name: string;
  connected: boolean;
  last?: LastSync | null;
  /** Shown in the card's corner instead of Connected / Not connected. */
  note?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const params = useSearchParams();
  // A link such as /settings#llm opens the form straight away, as the page used to show it. The URL changes
  // without a new mount when the link is pressed on Settings, so params is a dep to run this again then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: params is a signal that the URL changed, not a value read here
  useEffect(() => {
    if (id && window.location.hash === `#${id}`) setOpen(true);
  }, [id, params]);
  // Closing the form drops its hash, so the next press of the link is a real URL change.
  const close = () => {
    setOpen(false);
    if (id && window.location.hash === `#${id}`) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  };
  return (
    <div id={id} className="h-full scroll-mt-8">
      <Panel
        title={name}
        note={note ?? (connected ? "Connected" : "Not connected")}
        className="flex h-full flex-col"
      >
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
        <div className="mt-auto">
          <Button onClick={() => setOpen(true)}>{connected ? `Manage ${name}` : `Set up ${name}`}</Button>
        </div>
      </Panel>
      <Dialog open={open} onClose={close} title={name} keepMounted>
        {children}
      </Dialog>
    </div>
  );
}
