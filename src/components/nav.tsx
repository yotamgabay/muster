"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  ["/", "Today"],
  ["/presence", "Presence"],
  ["/planner", "Sprint"],
  ["/meetings", "Meetings"],
  ["/team", "Team"],
  ["/settings", "Settings"],
] as const;
const UNDER: Record<string, string[]> = { "/": ["/standup"], "/team": ["/people", "/flow"] };

export function Nav() {
  const path = usePathname();
  return (
    <nav
      aria-label="Main"
      className="flex gap-1 overflow-x-auto max-lg:gap-0 max-lg:order-last max-lg:w-full lg:flex-col"
    >
      {LINKS.map(([href, label]) => {
        const on =
          (href === "/" ? path === "/" : path.startsWith(href)) || !!UNDER[href]?.some((x) => path.startsWith(x));
        return (
          <Link
            key={href}
            href={href}
            aria-current={on ? "page" : undefined}
            className={`flex min-h-10 shrink-0 items-center rounded-md px-1 max-sm:text-[13px] max-lg:flex-auto max-lg:justify-center lg:px-3 font-medium ${on ? "bg-side-ink text-side" : "text-side-dim hover:bg-side-raised hover:text-side-ink"}`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
