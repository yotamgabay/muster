"use client";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Button } from "@/components/ui";
import type { LastSync } from "./connections";

/**
 * One connection as a row in the list: its icon, name, state and one button that opens the existing form in a dialog.
 * Leave `last` out for a connection that does not sync (LiteLLM).
 */
export function ConnectionCard({
  id,
  name,
  icon,
  connected,
  last,
  note,
  children,
}: {
  id?: string;
  name: string;
  icon: ReactNode;
  connected: boolean;
  last?: LastSync | null;
  /** Shown instead of Connected / Not connected. */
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
    <li id={id} className="flex flex-wrap items-center gap-3 px-3 py-2 scroll-mt-8">
      {icon}
      <span className="font-semibold">{name}</span>
      <span className="text-sm text-dim">
        {note ?? (connected ? "Connected" : "Not connected")}
        {last !== undefined && (last || connected) && (
          <>
            {" · "}
            {last ? (
              <>
                Last sync {last.at}
                {last.ok ? "" : <span className="font-medium text-accent">: failed.</span>}
              </>
            ) : (
              "Not synced yet."
            )}
          </>
        )}
      </span>
      <Button
        className="ms-auto"
        aria-label={`${connected ? "Manage" : "Set up"} ${name}`}
        onClick={() => setOpen(true)}
      >
        {connected ? "Manage" : "Set up"}
      </Button>
      <Dialog open={open} onClose={close} title={name} keepMounted>
        {children}
      </Dialog>
    </li>
  );
}
