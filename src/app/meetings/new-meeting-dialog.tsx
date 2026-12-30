"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/dialog";
import { useStrings } from "@/components/strings";
import { quietLink } from "@/components/ui";
import { NewMeeting } from "./new-meeting";

/**
 * The "New meeting" link at the end of the Meetings page. It opens the new-meeting form in a dialog. `?new=` (from
 * the palette, or Today's "Record meeting") opens it too, and focuses Record without starting anything.
 */
export function NewMeetingButton({
  live,
  today,
  members,
}: {
  live: boolean;
  today: string;
  /** The active team members, for a 1:1. */
  members: { id: number; name: string }[];
}) {
  const t = useStrings().library;
  const fresh = useSearchParams().get("new");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (fresh) setOpen(true);
  }, [fresh]);

  // Only the new-meeting parameter goes; any other part of the address stays as it is.
  const close = () => {
    setOpen(false);
    const url = new URL(window.location.href);
    if (!url.searchParams.has("new")) return;
    url.searchParams.delete("new");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${quietLink} min-h-11`}>
        {t.newMeeting}
      </button>
      {/* Kept mounted, so a running import or a recording survives closing the dialog. */}
      <Dialog open={open} onClose={close} title={t.newMeeting} keepMounted>
        {live ? (
          <NewMeeting today={today} members={members} focusKey={fresh ?? ""} onError={() => setOpen(true)} />
        ) : (
          <p>
            <Link href="/settings" className="font-medium underline underline-offset-2">
              {t.switchOwn}
            </Link>{" "}
            {t.switchRest}
          </p>
        )}
      </Dialog>
    </>
  );
}
