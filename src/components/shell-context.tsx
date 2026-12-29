"use client";
import Link from "next/link";
import { createContext, type PropsWithChildren, useContext } from "react";
import { useStrings } from "@/components/strings";
import { toneFor } from "@/lib/palette";

/** What the shell knows about the data set: whether it is the sample team, and the team's names in order. */
const ShellContext = createContext<{ demo: boolean; team: string[] }>({ demo: false, team: [] });

export function ShellProvider({ demo, team, children }: PropsWithChildren<{ demo: boolean; team: string[] }>) {
  return <ShellContext.Provider value={{ demo, team }}>{children}</ShellContext.Provider>;
}

export function useTeam(): string[] {
  return useContext(ShellContext).team;
}

export function useDemo(): boolean {
  return useContext(ShellContext).demo;
}

/** Below the page header on every page, on the sample team only. */
export function DemoNotice() {
  const { demo } = useContext(ShellContext);
  const t = useStrings();
  if (!demo) return null;
  return (
    <Link
      href="/settings"
      className="-order-1 -mt-2 mb-4 ms-auto block w-fit rounded-md bg-sunk px-3 py-1.5 text-sm font-medium underline underline-offset-2"
    >
      {t.demoNotice}
    </Link>
  );
}

/** Initials on a colour that belongs to this name: the first six team members each have their own tone. */
export function Initials({ name, small = false }: { name: string; small?: boolean }) {
  const team = useTeam();
  // A namesake's role or number, as in "Dana (QA)", is not part of the name. Brackets in a member's own name are.
  const base = team.includes(name) ? name : (team.find((t) => name.startsWith(`${t} (`)) ?? name);
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-medium ${small ? "size-6 text-xs" : "size-9 text-sm"}`}
      style={{ backgroundColor: toneFor(base, team), color: "#ffffff" }}
    >
      {base
        .split(/\s+/)
        .map((w) => w[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()}
    </span>
  );
}
