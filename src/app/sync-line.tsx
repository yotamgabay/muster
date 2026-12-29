"use client";
import Link from "next/link";
import { useStrings } from "@/components/strings";
import { requestSync, useAction } from "./settings/form";

/** One quiet line on Today: how old the data is, and one button that syncs everything connected. */
export function SyncLine({ updated, failed }: { updated: string; failed: string | null }) {
  const { syncing, result, runSync } = useAction();
  const t = useStrings().today.sync;
  // A failure from this press is shown once, even before the page reloads with the same news.
  const problem = failed ?? (result && !result.ok ? result.message : null);
  return (
    <div className="-mt-4 mb-4 flex flex-wrap items-center gap-x-3 text-sm text-dim">
      <p role="status">
        {updated}.
        {syncing
          ? ` ${t.slow}`
          : problem && (
              <>
                {" "}
                <span className="font-medium text-accent">{problem}</span>{" "}
                <Link href="/settings" className="underline underline-offset-2">
                  {t.why}
                </Link>
              </>
            )}
      </p>
      <button
        type="button"
        disabled={syncing}
        onClick={() => runSync("sync", () => requestSync("all"))}
        className="min-h-8 font-medium text-ink underline underline-offset-2"
      >
        {syncing ? t.syncing : t.now}
      </button>
    </div>
  );
}
