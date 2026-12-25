"use client";
import Link from "next/link";
import { syncConnected } from "./settings/actions";
import { useAction } from "./settings/form";

/** One quiet line on Today: how old the data is, and one button that syncs everything connected. */
export function SyncLine({ updated, failed }: { updated: string; failed: string | null }) {
  const { pending, result, run } = useAction();
  // A failure from this press is shown once, even before the page reloads with the same news.
  const problem = failed ?? (result && !result.ok ? result.message : null);
  return (
    <div className="-mt-4 mb-4 flex flex-wrap items-center gap-x-3 text-sm text-dim">
      <p role="status">
        {updated}.
        {pending ? (
          " This can take a few minutes."
        ) : (
          problem && (
            <>
              {" "}
              <span className="font-medium text-accent">{problem}</span>{" "}
              <Link href="/settings" className="underline underline-offset-2">
                See why
              </Link>
            </>
          )
        )}
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() => run("sync", syncConnected)}
        className="min-h-8 font-medium text-ink underline underline-offset-2"
      >
        {pending ? "Syncing…" : "Sync now"}
      </button>
    </div>
  );
}
