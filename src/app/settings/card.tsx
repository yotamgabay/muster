"use client";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Dialog } from "@/components/dialog";
import { Button } from "@/components/ui";

/**
 * One connection opened beside the list: its name, who it is, what it does, and buttons that open the existing form
 * in a dialog. The words come in as props, so this calls no context.
 */
export function ConnectionCard({
  id,
  name,
  who,
  summary,
  connected,
  labels,
  disconnect,
  children,
}: {
  id?: string;
  name: string;
  who?: string;
  summary: string;
  connected: boolean;
  labels: { connect: string; disconnect: string; manage: string };
  /** The button that disconnects, shown while connected. */
  disconnect?: ReactNode;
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
    <div id={id} className="flex scroll-mt-8 flex-col gap-[30px]">
      <div>
        <h1 className="text-[30px] font-semibold leading-[1.2] tracking-[-0.015em]">{name}</h1>
        {who && <div className="mt-1.5 text-dim [overflow-wrap:anywhere]">{who}</div>}
      </div>
      <p className="max-w-[60ch] text-[17px]">{summary}</p>
      <div className="flex flex-wrap items-center gap-2.5">
        {connected ? (
          <>
            {disconnect}
            <Button className="min-h-11" onClick={() => setOpen(true)}>
              {labels.manage}
            </Button>
          </>
        ) : (
          <Button kind="primary" className="min-h-11" onClick={() => setOpen(true)}>
            {labels.connect}
          </Button>
        )}
      </div>
      <Dialog open={open} onClose={close} title={name} keepMounted>
        {children}
      </Dialog>
    </div>
  );
}
