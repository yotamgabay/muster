"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [["/", "Overview"], ["/presence", "Presence"], ["/flow", "Flow"], ["/planner", "Sprint planner"], ["/team", "Team"], ["/settings", "Settings"]] as const;

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto lg:flex-col">
      {LINKS.map(([href, label]) => {
        const on = href === "/" ? path === "/" : path.startsWith(href) || (href === "/team" && path.startsWith("/people"));
        return (
          <Link key={href} href={href} aria-current={on ? "page" : undefined}
            className={`flex min-h-10 shrink-0 items-center rounded-md px-3 font-medium ${on ? "bg-ink text-ground" : "text-dim hover:bg-sunk hover:text-ink"}`}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
