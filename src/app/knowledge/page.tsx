import type { Metadata } from "next";
import { cookies } from "next/headers";
import { unpushed } from "@/lib/brain/store";
import { today } from "@/lib/dates";
import { getMode, listMembers } from "@/lib/db";
import { knowledgeRows } from "@/lib/knowledge/queue";
import { LANG_COOKIE, parseLang } from "@/lib/lang";
import { listGuests } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { Knowledge } from "./queue";

export const metadata: Metadata = { title: "Knowledge" };

/**
 * The Knowledge screen: brain notes waiting for approval and the notes already kept, and one of them opened. The
 * listening engine itself sits in the sidebar, so it goes on between pages. Sample data never listens and proposes
 * nothing: no switch and no notes, only the empty mark.
 */
export default async function KnowledgePage({ searchParams }: { searchParams?: Promise<{ note?: string }> }) {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const strings = lang === "he" ? he : en;
  const picked = (await searchParams)?.note;
  const demo = getMode() === "demo";
  const members = demo ? [] : listMembers();
  const names = demo
    ? []
    : [
        ...new Set([
          ...members.filter((m) => m.active).map((m) => memberName(m, members)),
          ...listGuests().map((g) => g.name),
        ]),
      ];

  return (
    <div className="flex max-w-none! flex-1 max-[900px]:flex-col">
      <Knowledge
        t={strings.knowledge}
        title={strings.nav.knowledge}
        locale={lang === "he" ? "he-IL" : "en-GB"}
        today={today()}
        demo={demo}
        rows={demo ? [] : knowledgeRows()}
        picked={picked}
        names={names}
        waiting={!demo && unpushed("live").length > 0}
      />
    </div>
  );
}
