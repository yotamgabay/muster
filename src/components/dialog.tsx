"use client";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { useStrings } from "@/components/strings";

const VARIANT = {
  center: "m-auto w-[min(34rem,calc(100%-2rem))] max-h-[85dvh] rounded-[10px] dialog",
  wide: "m-auto w-[min(60rem,calc(100%-2rem))] max-h-[85dvh] rounded-[10px] dialog",
  card: "m-auto w-[min(44rem,calc(100%-2rem))] min-h-[min(28rem,85dvh)] max-h-[85dvh] rounded-[10px] dialog",
  drawer: "ms-auto me-0 my-0 h-dvh max-h-dvh max-w-none w-[min(28rem,100%)] drawer",
};

/**
 * A native modal dialog. Escape closes it, and so does a click on the backdrop.
 * Focus goes back to whatever opened it. Children exist only while it is open, unless `keepMounted`
 * keeps them there, so a form keeps what was typed or what is still running when the dialog closes.
 * `bare` keeps the title for screen readers only and puts the close button in the top right corner.
 */
export function Dialog({
  open,
  onClose,
  title,
  mark,
  variant = "center",
  keepMounted = false,
  bare = false,
  english = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Where the dialog's figures come from, shown after the title. */
  mark?: ReactNode;
  variant?: keyof typeof VARIANT;
  keepMounted?: boolean;
  bare?: boolean;
  /** The contents are not translated yet, so they stay left to right on a Hebrew screen. */
  english?: boolean;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const pressedInside = useRef(false);
  const titleId = useId();
  const t = useStrings();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      dir={english ? "ltr" : undefined}
      lang={english ? "en" : undefined}
      onClose={() => {
        opener.current?.focus();
        onClose();
      }}
      onKeyDown={(e) => {
        // Escape closes through the keyboard handler too; the native cancel is then suppressed.
        // While an Info note inside is open, Escape is left to the browser, which closes only that note.
        if (e.key === "Escape" && !e.currentTarget.querySelector(":popover-open")) {
          e.preventDefault();
          ref.current?.close();
        }
      }}
      onPointerDown={(e) => {
        pressedInside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedInside.current && e.target === e.currentTarget) ref.current?.close();
        pressedInside.current = false;
      }}
      className={`${VARIANT[variant]} border border-line bg-panel p-0 text-ink backdrop:bg-side/60`}
    >
      {bare ? (
        <div className="relative p-4 sm:p-5">
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t.close}
            onClick={() => ref.current?.close()}
            className="absolute end-3 top-3 z-10 grid size-9 place-items-center rounded-lg text-side-ink hover:bg-side-raised focus-visible:outline-side-ink"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2">
              <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
            </svg>
          </button>
          {(open || keepMounted) && children}
        </div>
      ) : (
        <div className="p-4 sm:p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <h2 id={titleId} className="min-w-0 text-[15px] font-semibold leading-snug break-words">
              {title}
              {mark}
            </h2>
            <button
              type="button"
              aria-label={t.close}
              onClick={() => ref.current?.close()}
              className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-panel hover:border-ink"
            >
              <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2">
                <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          {(open || keepMounted) && children}
        </div>
      )}
    </dialog>
  );
}
