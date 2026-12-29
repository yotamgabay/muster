import Link from "next/link";
import { useStrings } from "@/components/strings";
import type { PresenceStatus } from "@/lib/types";

export type SidebarPerson = { id: number; name: string; short: string; status: PresenceStatus | null };

/** The first word of each name, where no other name has it too; else the whole name (namesakes stay apart). */
export function shortNames(names: string[]): string[] {
  const firsts = names.map((n) => n.trim().split(/\s+/)[0] ?? n);
  return names.map((n, i) => {
    const first = firsts[i] ?? n;
    return firsts.filter((f) => f === first).length > 1 ? n : first;
  });
}

/** Today's team under the nav: a dot and a word per person. Nothing when there is nobody. */
export function SidebarTeam({ people }: { people: SidebarPerson[] }) {
  const t = useStrings();
  if (!people.length) return null;
  return (
    <section aria-label={t.onTeam} className="min-h-24 flex-1 overflow-y-auto max-[900px]:hidden">
      <Link
        href="/presence"
        className="block px-2.5 pb-2 text-[13px] text-dim hover:text-side-ink focus-visible:-outline-offset-2"
      >
        {t.onTeam}
      </Link>
      <ul className="flex flex-col gap-0.5">
        {people.map((p) => {
          const here = p.status === "office" || p.status === "remote";
          return (
            <li key={p.id}>
              <Link
                href={`/people/${p.id}`}
                className="flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-side-ink hover:bg-sel/55 focus-visible:-outline-offset-2"
              >
                <span
                  aria-hidden
                  className={`size-2 shrink-0 rounded-full ${here ? "bg-ok" : "border-[1.5px] border-dim"}`}
                />
                <bdi title={p.name} className="min-w-0 flex-1 truncate">
                  {p.short}
                </bdi>
                <span className="shrink-0 text-[13px] text-dim">
                  {p.status ? t.presence[p.status] : <span className="sr-only">{t.notMarked}</span>}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
