import { type ComponentProps, type ReactNode, useId } from "react";
import { type Lang, langDir } from "@/lib/lang";
import type { PresenceStatus } from "@/lib/types";
import { DemoNotice } from "./shell-context";

export { Initials } from "./shell-context";

/** Section labels and table headers. */
export const labelClass = "text-[13px] font-medium text-dim";
/** Panel titles. */
export const headingClass = "text-lg font-semibold";
/** Big figures. */
export const figureClass = "font-extrabold tracking-tight tabular-nums";
/** A small status chip. */
export const statusClass = "rounded-md px-2 py-0.5 text-xs font-semibold";

/** The top of every page: title, a short subtitle, and the main actions on the right. */
export function PageHead({
  title,
  sub,
  actions,
  mark,
  info,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  /** Where the page's figures come from, shown after the title. */
  mark?: ReactNode;
  /** A help button beside the title, kept out of the heading. */
  info?: ReactNode;
}) {
  return (
    <>
      <header className="-order-2 mb-4 flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 pt-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <h1 className="text-xl font-semibold tracking-tight">
            <bdi>{title}</bdi>
            {mark}
          </h1>
          {info}
          {sub && <p className="text-[13px] font-medium text-dim">{sub}</p>}
        </div>
        {actions && (
          <div className="ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">{actions}</div>
        )}
      </header>
      <DemoNotice />
    </>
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
    <section className={`min-w-0 rounded-[10px] border border-line ${tone} p-4 sm:p-5 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className={headingClass}>{title}</h2>}
            {note && <p className="text-sm text-dim">{note}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
/**
 * A disclosure arrow. Pass a rotate class that matches the group it belongs to, such as
 * `group-open:rotate-90` or, inside a named group, `group-open/name:rotate-90`.
 */
export function Chevron({ className = "" }: { className?: string }) {
  // Points right in English and left in Hebrew, so a closed row points to where its text starts.
  return (
    <span className="inline-flex shrink-0 rtl:-scale-x-100">
      <svg
        aria-hidden
        viewBox="0 0 12 12"
        className={`size-3 shrink-0 fill-none stroke-dim stroke-2 transition-transform motion-reduce:transition-none ${className}`}
      >
        <path d="M4 1.5 8.500 6 4 10.500" />
      </svg>
    </span>
  );
}
/** A panel that starts closed. For detail most visits do not need. */
export function Fold({
  title,
  note,
  children,
  className = "",
  lang,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
  className?: string;
  /** The language of the box's words: sets its direction. Left out, the box keeps its parent's. */
  lang?: Lang;
}) {
  return (
    <details
      dir={lang && langDir(lang)}
      lang={lang}
      className={`group min-w-0 rounded-[10px] border border-line bg-panel ${className}`}
    >
      <summary className="flex min-h-14 list-none items-center gap-3 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <Chevron className="group-open:rotate-90" />
        <span className="min-w-0">
          <span className="font-medium">{title}</span>
          {note && <span className="ms-3 text-sm text-dim">{note}</span>}
        </span>
      </summary>
      <div className="px-4 pb-5 pt-1 sm:px-5">{children}</div>
    </details>
  );
}
const BTN =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 font-medium transition-colors";
export const buttonClass = {
  primary: `${BTN} border-brand bg-brand text-on-brand`,
  plain: `${BTN} border-line bg-panel hover:border-brand`,
};
/** A quiet text link or text button: no border, no background. */
export const quietLink = "text-sm text-dim underline underline-offset-2 hover:text-ink";
export function Button({
  kind = "plain",
  className = "",
  ...p
}: ComponentProps<"button"> & { kind?: keyof typeof buttonClass }) {
  return <button type="button" {...p} className={`${buttonClass[kind]} ${className}`} />;
}
export const inputClass =
  "min-h-11 w-full rounded-lg border border-line bg-panel px-3 text-base text-ink placeholder:text-dim";
export function Field({
  label,
  info,
  htmlFor,
  children,
}: {
  label: string;
  /** An "i" mark (Info) beside the label, holding the help text. */
  info?: ReactNode;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      {info ? (
        <div className="mb-1 flex items-center gap-2">
          <label htmlFor={htmlFor} className="block text-sm font-medium">
            {label}
          </label>
          {info}
        </div>
      ) : (
        <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium">
          {label}
        </label>
      )}
      {children}
    </div>
  );
}
/**
 * A small "i" mark that opens how a figure is measured, in a popover, so the page itself carries no explaining text.
 * No client JavaScript: the browser opens and closes the popover.
 */
export function Info({ label = "How this is measured", children }: { label?: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-label={label}
        title={label}
        className="inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-full border border-line align-middle text-xs font-semibold leading-none text-dim hover:text-ink"
      >
        i
      </button>
      <span
        id={id}
        popover="auto"
        className="hidden open:block m-auto max-w-sm rounded-[10px] border border-line bg-panel p-4 text-start text-sm font-normal normal-case tracking-normal text-ink"
      >
        {children}
      </span>
    </>
  );
}
/** A small grey label: a chip for a state or a small sample. */
export function Chip({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span title={title} className="rounded-full border border-line bg-sunk px-2 py-0.5 text-xs font-medium text-ink">
      {children}
    </span>
  );
}
/** A chip that names a note, with the note's words behind the "i" mark. */
export function Note({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Chip>{label}</Chip>
      <Info label={label}>{children}</Info>
    </span>
  );
}
/** One big figure with its name under it. */
export function Figure({ value, label }: { value: ReactNode; label: ReactNode }) {
  return (
    <div className="grid content-start gap-1 rounded-lg bg-sunk p-3">
      <p className={`text-3xl ${figureClass}`}>{value}</p>
      <p className="text-sm text-dim">{label}</p>
    </div>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-[10px] border border-dashed border-line p-6 text-center">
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
export function PresenceTag({ status, label }: { status: PresenceStatus | null; label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm">
      <span aria-hidden className={`size-2 rounded-full ${status ? PRESENCE_META[status].bg : "border border-dim"}`} />
      {label ?? (status ? PRESENCE_META[status].label : "Not marked")}
    </span>
  );
}
