"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS: readonly [string, string][] = [
  ["/", "Today"],
  ["/presence", "Presence"],
  ["/reviews", "Reviews"],
  ["/meetings", "Meetings"],
  ["/knowledge", "Knowledge"],
  ["/team", "Team"],
];
// The gear: a 24 x 24 grid with a 2-unit stroke.
const SETTINGS_ICON =
  "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z";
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
            className={`flex h-14 shrink-0 items-center px-3 font-medium text-side-dim hover:text-side-ink max-sm:px-1.5 max-sm:text-[13px] max-lg:h-11 max-lg:flex-auto max-lg:justify-center ${on ? "font-semibold text-side-ink shadow-[inset_0_-3px_var(--color-spark)]" : ""}`}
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
