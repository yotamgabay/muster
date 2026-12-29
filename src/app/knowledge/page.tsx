import type { Metadata } from "next";
import { ListenSwitch } from "@/components/listening";
import { PageHead } from "@/components/ui";
import { listCards, listRuns, unpushed } from "@/lib/brain/store";
import { getMode, listMembers } from "@/lib/db";
import { listNotes } from "@/lib/knowledge/store";
import { listGuests } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { Notes } from "./notes";
import { Proposed } from "./proposed";

export const metadata: Metadata = { title: "Knowledge" };

/**
 * Brain notes waiting for approval, then passages kept from listening. The engine itself sits in the header, so it goes
 * on between pages. Sample data never listens and proposes nothing: no switch and no notes, only the empty mark.
 */
export default function KnowledgePage() {
  const demo = getMode() === "demo";
  return (
    <>
      <PageHead title="Knowledge" actions={demo ? undefined : <ListenSwitch />} />
      <div className="flex flex-col gap-5">
        {!demo && <ProposedNotes />}
        <Notes notes={demo ? [] : listNotes()} />
      </div>
    </>
  );
}

function ProposedNotes() {
  const members = listMembers();
  const approved = unpushed("live");
  return (
    <Proposed
      cards={listCards("live")}
      failed={approved.filter((n) => n.error).map(({ id, text, error }) => ({ id, text, error }))}
      runs={listRuns("live")}
      names={[
        ...new Set([
          ...members.filter((m) => m.active).map((m) => memberName(m, members)),
          ...listGuests().map((g) => g.name),
        ]),
      ]}
      waiting={approved.length > 0}
    />
  );
}
