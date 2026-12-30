"use client";
import Link from "next/link";
import { useStrings } from "@/components/strings";
import type { PresenceStatus } from "@/lib/types";

export type SidebarPerson = {
  id: number;
  name: string;
  short: string;
  status: PresenceStatus | null;
  /** Live calls are not known yet, so this is set only by demo data. */
  inCall?: boolean;
};

/** The dot and the word for one person. A call wins; office and remote are green with no word; leave reads Away. */
export function presenceLook(
  status: PresenceStatus | null,
  inCall: boolean,
): { dot: "ok" | "call" | "hollow"; word: "call" | "away" | null } {
  if (inCall) return { dot: "call", word: "call" };
  if (status === "office" || status === "remote") return { dot: "ok", word: null };
  if (status) return { dot: "hollow", word: "away" };
  return { dot: "hollow", word: null };
}

const DOT = { ok: "bg-ok", call: "bg-brand", hollow: "border-[1.5px] border-dim" } as const;

/** Today's team under the nav: a dot and a word per person. Nothing when there is nobody. */
export function SidebarTeam({ people }: { people: SidebarPerson[] }) {
  const t = useStrings();
  if (!people.length) return null;
  return (
    <section
      aria-label={t.onTeam}
      className="mt-2 flex min-h-24 flex-1 flex-col gap-[9px] overflow-y-auto px-2.5 max-[900px]:hidden"
    >
      <Link href="/presence" className="block text-[13px] text-dim hover:text-side-ink focus-visible:-outline-offset-2">
        {t.onTeam}
      </Link>
      <ul className="flex flex-col gap-[9px]">
        {people.map((p) => {
          const { dot, word } = presenceLook(p.status, !!p.inCall);
          return (
            <li key={p.id}>
              <Link
                href={`/people/${p.id}`}
                title={p.status ? t.presence[p.status] : t.notMarked}
                className="flex min-h-[26px] items-center gap-[9px] text-sm text-side-ink focus-visible:-outline-offset-2"
              >
                <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[dot]}`} />
                <bdi title={p.name} className="min-w-0 flex-1 truncate">
                  {p.short}
                </bdi>
                {word ? (
                  <span className="shrink-0 whitespace-nowrap text-[13px] text-dim">
                    {word === "call" ? t.inCall : t.away}
                  </span>
                ) : null}
                {p.status ? null : <span className="sr-only">{t.notMarked}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
