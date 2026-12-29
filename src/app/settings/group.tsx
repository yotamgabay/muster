import type { ReactNode } from "react";
import { labelClass } from "@/components/ui";

/** One settings group: a small heading over its controls, with a rule below. No box and no shadow. */
export function Group({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 border-b border-line py-4 first:pt-0 last:border-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className={labelClass} tabIndex={-1}>
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}
