import type { ReactNode } from "react";

/**
 * A closed settings section. Its summary row shows the current value; the body opens on click.
 * With no value, the row shows the title alone.
 */
export function Section({ title, value, children }: { title: string; value?: ReactNode; children: ReactNode }) {
  return (
    <details className="min-w-0 border-b border-line">
      <summary className="py-3 break-words">
        {value === undefined ? (
          <span className="font-semibold">{title}</span>
        ) : (
          <>
            <span className="font-semibold">{title}:</span> <span className="text-dim">{value}</span>
          </>
        )}
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}
