"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

// Each icon is the path data for a 24 x 24 grid with a 2-unit stroke.
const LINKS: readonly [string, string, string][] = [
  ["/", "Today", "M3 11 12 4l9 7M5 10v10h14V10"],
  ["/presence", "Presence", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3.6-7 8-7s8 3 8 7"],
  ["/planner", "Sprint", "M4 20V10M10 20V4M16 20v-7M22 20H2"],
  ["/reviews", "Reviews", "M4 5h16v11H9l-5 4V5ZM8 9h8M8 12h5"],
  ["/meetings", "Meetings", "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3"],
  [
    "/team",
    "Team",
    "M16 19c0-2.5-1.8-4-4-4s-4 1.5-4 4M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 19c0-2 1.3-3.4 3-3.8M21 19c0-2-1.3-3.4-3-3.8",
  ],
];
const SETTINGS_ICON =
  "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0-6v2m0 14v2m9-9h-2M5 12H3m15.4-6.4-1.4 1.4M7 17l-1.4 1.4m0-12.8L7 7m10 10 1.4 1.4";
const CLOCK_ICON = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2";
const UNDER: Record<string, string[]> = { "/": ["/standup"], "/team": ["/people", "/flow"] };

function NavLink({
  href,
  label,
  icon,
  on,
  sub,
  current = "page",
}: {
  href: string;
  label: string;
  icon: string;
  on: boolean;
  sub?: boolean;
  current?: "page" | "true";
}) {
  const look = !on
    ? "text-side-dim hover:bg-side-raised hover:text-side-ink"
    : sub
      ? "bg-side-raised text-side-ink"
      : "bg-panel text-brand dark:bg-side-ink dark:text-side";
  return (
    <Link
      href={href}
      aria-current={on ? current : undefined}
      className={`flex min-h-9 shrink-0 items-center rounded-lg px-1 max-sm:text-[13px] max-lg:flex-auto max-lg:justify-center lg:gap-2.5 lg:px-3 font-medium ${sub ? "max-lg:hidden lg:ml-6" : ""} ${look}`}
    >
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="size-4 shrink-0 fill-none stroke-current stroke-2 max-lg:hidden"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={icon} />
      </svg>
      {label}
    </Link>
  );
}

export function Nav() {
  const path = usePathname();
  const delivery = path.startsWith("/flow");
  return (
    <nav
      aria-label="Main"
      className="flex gap-1 overflow-x-auto max-lg:gap-0 max-lg:order-last max-lg:w-full lg:flex-col lg:gap-0.5"
    >
      {LINKS.map(([href, label, icon]) => {
        const on =
          (href === "/" ? path === "/" : path.startsWith(href)) || !!UNDER[href]?.some((x) => path.startsWith(x));
        // On Delivery times, Team stays highlighted but the sub-item below it is the one that says "page".
        const current = href === "/team" && delivery ? "true" : "page";
        return <NavLink key={href} href={href} label={label} icon={icon} on={on} current={current} />;
      })}
      <NavLink href="/flow" label="Delivery times" icon={CLOCK_ICON} on={delivery} sub />
    </nav>
  );
}

/** Settings sits at the foot of the sidebar, apart from the main pages. */
export function SettingsLink() {
  const path = usePathname();
  return <NavLink href="/settings" label="Settings" icon={SETTINGS_ICON} on={path.startsWith("/settings")} />;
}
