"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS: readonly [string, string][] = [
  ["/", "Today"],
  ["/presence", "Presence"],
  ["/planner", "Sprint"],
  ["/reviews", "Reviews"],
  ["/meetings", "Meetings"],
  ["/team", "Team"],
];
// The gear: a 24 x 24 grid with a 2-unit stroke.
const SETTINGS_ICON =
  "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0-6v2m0 14v2m9-9h-2M5 12H3m15.4-6.4-1.4 1.4M7 17l-1.4 1.4m0-12.8L7 7m10 10 1.4 1.4";
const UNDER: Record<string, string[]> = { "/": ["/standup"], "/team": ["/people", "/flow"] };

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex overflow-x-auto max-lg:order-last max-lg:w-full">
      {LINKS.map(([href, label]) => {
        const on =
          (href === "/" ? path === "/" : path.startsWith(href)) || !!UNDER[href]?.some((x) => path.startsWith(x));
        // On Delivery times, Team stays lit as a section, not as the page.
        const current = href === "/team" && path.startsWith("/flow") ? "true" : "page";
        return (
          <Link
            key={href}
            href={href}
            aria-current={on ? current : undefined}
            className={`flex h-14 shrink-0 items-center px-3 font-medium text-side-dim hover:text-side-ink max-sm:text-[13px] max-lg:h-11 max-lg:flex-auto max-lg:justify-center ${on ? "font-semibold text-side-ink shadow-[inset_0_-3px_var(--color-spark)]" : ""}`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Settings: a gear at the end of the top bar. */
export function SettingsLink() {
  const path = usePathname();
  const on = path.startsWith("/settings");
  return (
    <Link
      href="/settings"
      aria-label="Settings"
      title="Settings"
      aria-current={on ? "page" : undefined}
      className={`grid size-9 place-items-center rounded-lg text-side-dim hover:text-side-ink ${on ? "bg-side-raised text-side-ink" : ""}`}
    >
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="size-5 fill-none stroke-current stroke-2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={SETTINGS_ICON} />
      </svg>
    </Link>
  );
}
