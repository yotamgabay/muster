"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Each icon is drawn on a 24 x 24 grid with a 2-unit stroke.
const LINKS: readonly [string, string, ReactNode][] = [
  ["/", "Today", <path d="M3 11 12 4l9 7M5 10v10h14V10" />],
  ["/presence", "Presence", <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3.6-7 8-7s8 3 8 7" />],
  ["/planner", "Sprint", <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />],
  [
    "/meetings",
    "Meetings",
    <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3" />,
  ],
  [
    "/team",
    "Team",
    <path d="M16 19c0-2.5-1.8-4-4-4s-4 1.5-4 4M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 19c0-2 1.3-3.4 3-3.8M21 19c0-2-1.3-3.4-3-3.8" />,
  ],
  [
    "/settings",
    "Settings",
    <path d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0-6v2m0 14v2m9-9h-2M5 12H3m15.4-6.4-1.4 1.4M7 17l-1.4 1.4m0-12.8L7 7m10 10 1.4 1.4" />,
  ],
];
const UNDER: Record<string, string[]> = { "/": ["/standup"], "/team": ["/people", "/flow"] };

export function Nav() {
  const path = usePathname();
  return (
    <nav
      aria-label="Main"
      className="flex gap-1 overflow-x-auto max-lg:gap-0 max-lg:order-last max-lg:w-full lg:flex-col lg:gap-2"
    >
      {LINKS.map(([href, label, icon]) => {
        const on =
          (href === "/" ? path === "/" : path.startsWith(href)) || !!UNDER[href]?.some((x) => path.startsWith(x));
        return (
          <Link
            key={href}
            href={href}
            aria-current={on ? "page" : undefined}
            className={`flex min-h-10 shrink-0 items-center rounded-md px-1 max-sm:text-[13px] max-lg:flex-auto max-lg:justify-center lg:gap-2 lg:px-3 font-medium ${on ? "bg-side-ink text-side" : "text-side-dim hover:bg-side-raised hover:text-side-ink"}`}
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-4 shrink-0 fill-none stroke-current stroke-2 max-lg:hidden"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {icon}
            </svg>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
