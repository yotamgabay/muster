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
      {demo ? <Mark /> : <Notes notes={listNotes()} />}
    </div>
  );
}

function Mark() {
  return (
    <div className="grid place-items-center rounded-[10px] border border-dashed border-line py-10 text-dim">
      <svg aria-hidden viewBox="0 0 24 24" className="size-8 fill-none stroke-current stroke-2">
        <path
          d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4zM5 17a3 3 0 0 1 3-3h11"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
