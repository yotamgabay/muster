import type { Metadata } from "next";
import { ListenSwitch } from "@/components/listening";
import { PageHead } from "@/components/ui";
import { getMode } from "@/lib/db";
import { listNotes } from "@/lib/knowledge/store";
import { Notes } from "./notes";

export const metadata: Metadata = { title: "Knowledge" };

/**
 * Passages kept from listening, as text. The engine itself sits in the header, so it goes on between pages. Sample
 * data never listens: no switch and no notes, only the empty mark.
 */
export default function KnowledgePage() {
  const demo = getMode() === "demo";
  return (
    <div className="flex flex-col gap-5">
      <PageHead title="Knowledge" actions={demo ? undefined : <ListenSwitch />} />
      <Notes notes={demo ? [] : listNotes()} />
    </div>
  );
}
