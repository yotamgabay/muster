import Link from "next/link";

const TABS = [
  ["list", "Team list", "/team"],
  ["delivery", "Delivery times", "/flow"],
  ["presence", "Presence", "/presence"],
] as const;

/** The three views of the team: the team list, delivery times and presence. Each page shows it above its content. */
export function TeamTabs({
  current,
  labels = {},
}: {
  current: "list" | "delivery" | "presence";
  /** The words of each tab, in the page's language. Left out, the English words are used. */
  labels?: Partial<Record<"list" | "delivery" | "presence", string>>;
}) {
  return (
    <nav aria-label="Team views" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
      {TABS.map(([id, english, href]) => {
        const on = id === current;
        return (
          <Link
            key={id}
            href={href}
            aria-current={on ? "page" : undefined}
            className={`-outline-offset-2 flex min-h-11 shrink-0 items-center border-b-[3px] px-3 ${on ? "border-brand font-semibold text-ink" : "border-transparent text-dim hover:text-ink"}`}
          >
            {labels[id] ?? english}
          </Link>
        );
      })}
    </nav>
  );
}
