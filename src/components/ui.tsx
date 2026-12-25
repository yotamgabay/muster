import type { ComponentProps, ReactNode } from "react";
import type { PresenceStatus } from "@/lib/types";

/** Page title row. `actions` sit on the right. */
export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-3xl font-medium leading-tight tracking-tight sm:text-4xl">{title}</h1>
        {sub && <p className="mt-1 max-w-[70ch] text-dim">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
export function Panel({
  title,
  note,
  actions,
  children,
  tone = "bg-panel",
  className = "",
}: {
  title?: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  /** Background class, for a panel whose colour carries its answer. */
  tone?: string;
  className?: string;
}) {
  return (
    <section className={`min-w-0 rounded-lg ${tone} p-4 sm:p-5 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="text-lg font-medium leading-snug">{title}</h2>}
            {note && <p className="text-sm text-dim">{note}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
/** A panel that starts closed. For detail most visits do not need. */
export function Fold({
  title,
  note,
  children,
  className = "",
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details className={`group min-w-0 rounded-lg bg-panel ${className}`}>
      <summary className="flex min-h-14 list-none items-center gap-3 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <svg
          aria-hidden
          viewBox="0 0 12 12"
          className="size-3 shrink-0 fill-none stroke-dim stroke-2 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        >
          <path d="M4 1.5 8.500 6 4 10.500" />
        </svg>
        <span className="min-w-0">
          <span className="font-medium">{title}</span>
          {note && <span className="ml-3 text-sm text-dim">{note}</span>}
        </span>
      </summary>
      <div className="px-4 pb-5 pt-1 sm:px-5">{children}</div>
    </details>
  );
}
const BTN = "inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 font-medium transition-colors";
export const buttonClass = {
  primary: `${BTN} bg-brand text-on-brand hover:brightness-110`,
  plain: `${BTN} border border-line bg-panel hover:border-ink`,
};
export function Button({
  kind = "plain",
  className = "",
  ...p
}: ComponentProps<"button"> & { kind?: keyof typeof buttonClass }) {
  return <button type="button" {...p} className={`${buttonClass[kind]} ${className}`} />;
}
export const inputClass =
  "min-h-10 w-full rounded-md border border-line bg-panel px-3 text-base text-ink placeholder:text-dim";
export function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: ReactNode;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-sm text-dim">{hint}</p>}
    </div>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-line p-6 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-dim">{children}</div>}
    </div>
  );
}

export const PRESENCE_META: Record<PresenceStatus, { label: string; letter: string; bg: string; border: string }> = {
  office: { label: "Office", letter: "O", bg: "bg-office", border: "border-office" },
  remote: { label: "Remote", letter: "R", bg: "bg-remote", border: "border-remote" },
  vacation: { label: "Vacation", letter: "V", bg: "bg-vacation", border: "border-vacation" },
  sick: { label: "Sick", letter: "S", bg: "bg-sick", border: "border-sick" },
  other: { label: "Other leave", letter: "L", bg: "bg-other", border: "border-other" },
};
/** Colour chip plus label, so status never depends on colour alone. */
export function PresenceTag({ status }: { status: PresenceStatus | null }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm">
      <span aria-hidden className={`size-3 rounded-sm ${status ? PRESENCE_META[status].bg : "border border-dim"}`} />
      {status ? PRESENCE_META[status].label : "Not marked"}
    </span>
  );
}
export function Initials({ name }: { name: string }) {
  return (
    <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-sunk text-sm font-medium">
      {name
        .split(/\s+/)
        .map((w) => w[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()}
    </span>
  );
}
