import Link from "next/link";

const TABS = [
  ["list", "Team list", "/team"],
  ["delivery", "Delivery times", "/flow"],
] as const;

/** The two views of the team: the team list and delivery times. Both pages show it above their content. */
export function TeamTabs({ current }: { current: "list" | "delivery" }) {
  return (
    <nav aria-label="Team views" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
      {TABS.map(([id, label, href]) => {
        const on = id === current;
        return (
          <Link
            key={id}
            href={href}
            aria-current={on ? "page" : undefined}
            className={`-outline-offset-2 flex min-h-11 shrink-0 items-center border-b-[3px] px-3 ${on ? "border-spark font-semibold text-ink" : "border-transparent text-dim hover:text-ink"}`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
