"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import { useStrings } from "@/components/strings";

// The nav icons: 20 x 20 paths, drawn with a 1.6 stroke (docs/v2/design-source.txt).
const ICON = {
  today:
    "M10 3v1.5M10 15.5V17M3 10h1.5M15.5 10H17M5 5l1 1M14 14l1 1M15 5l-1 1M6 14l-1 1M7 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  meetings: "M7.5 5.5a2.5 2.5 0 0 1 5 0v4a2.5 2.5 0 0 1-5 0zM4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5",
  reviews:
    "M5.5 7v6M5.5 3a2 2 0 1 0 0 4a2 2 0 0 0 0-4M5.5 13a2 2 0 1 0 0 4a2 2 0 0 0 0-4M14.5 13a2 2 0 1 0 0 4a2 2 0 0 0 0-4M14.5 13V8a2.5 2.5 0 0 0-2.5-2.5h-2",
  team: "M7.5 4a2.7 2.7 0 1 0 0 5.4a2.7 2.7 0 0 0 0-5.4M2.5 16c0-3 2-4.5 5-4.5s5 1.5 5 4.5M13 4.5a2.5 2.5 0 0 1 0 4.7M14.5 11.8c2 .5 3 1.9 3 4.2",
  knowledge: "M4 4.5A1.5 1.5 0 0 1 5.5 3H16v14H5.5A1.5 1.5 0 0 1 4 15.5zM4 14.5A1.5 1.5 0 0 1 5.5 13H16M8 6.5h4.5",
  settings: "M3 6h8M15 6h2M3 14h2M9 14h8M11 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M5 14a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
} as const;
const LINKS: readonly [string, keyof typeof ICON][] = [
  ["/", "today"],
  ["/meetings", "meetings"],
  ["/reviews", "reviews"],
  ["/team", "team"],
  ["/knowledge", "knowledge"],
  ["/settings", "settings"],
];
// Pages that light a tab without being under its own address. Presence and people live under Team.
const UNDER: Record<string, string[]> = { "/": ["/standup"], "/team": ["/people", "/flow", "/presence"] };

/**
 * The sidebar's main links. `badge` sits right after Meetings (the recording time while recording), and `ask` (the
 * Ask Shlomi box) sits between Knowledge and Settings. `counts` put a number at the end of Today and Reviews, when above 0.
 */
export function Nav({
  badge,
  ask,
  counts,
}: {
  badge?: ReactNode;
  ask?: ReactNode;
  counts?: { today?: number; reviews?: number };
}) {
  const path = usePathname();
  const t = useStrings();
  return (
    <nav aria-label={t.nav.main} className="flex flex-col gap-0.5 max-[900px]:flex-row max-[900px]:flex-wrap">
      {LINKS.map(([href, icon]) => {
        const label = t.nav[icon];
        const on =
          (href === "/" ? path === "/" : path.startsWith(href)) || !!UNDER[href]?.some((x) => path.startsWith(x));
        // On Delivery times and Presence, Team stays lit as a section, not as the page.
        const current =
          href === "/team" && (path.startsWith("/flow") || path.startsWith("/presence")) ? "true" : "page";
        const count = href === "/" ? counts?.today : href === "/reviews" ? counts?.reviews : undefined;
        const link = (
          <Link
            href={href}
            aria-current={on ? current : undefined}
            className={`flex min-h-11 shrink-0 items-center gap-[11px] rounded-lg px-2.5 ${href === "/meetings" ? "flex-1" : ""} ${on ? "bg-sel font-semibold text-brand" : "font-normal text-side-dim hover:bg-sel/55 hover:text-side-ink"}`}
          >
            <svg
              aria-hidden
              viewBox="0 0 20 20"
              width={19}
              height={19}
              className="shrink-0 fill-none stroke-current"
              strokeWidth={1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={ICON[icon]} />
            </svg>
            <span className="flex-1">{label}</span>
            {count ? <span className="whitespace-nowrap text-[13px] font-normal text-dim">{count}</span> : null}
          </Link>
        );
        return (
          <Fragment key={href}>
            {href === "/meetings" ? (
              <div className="flex items-center">
                {link}
                {badge}
              </div>
            ) : (
              link
            )}
            {href === "/knowledge" && ask}
          </Fragment>
        );
      })}
    </nav>
  );
}
