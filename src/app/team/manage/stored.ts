import { listMembers, listNotes, listPresence } from "@/lib/db";
import { rememberedVoices } from "@/lib/meetings/store";

/** What deleting a person also removes: their presence days, their 1:1 notes and their remembered voice. */
export interface Stored {
  presence: number;
  notes: number;
  voice: boolean;
}

/** Every day, past and planned, so the count is the whole history. */
export function storedByMember(): Record<number, Stored> {
  const out: Record<number, Stored> = {};
  for (const m of listMembers()) out[m.id] = { presence: 0, notes: 0, voice: false };
  for (const p of listPresence("0000-01-01", "9999-12-31")) {
    const s = out[p.memberId];
    if (s) s.presence += 1;
  }
  for (const n of listNotes()) {
    const s = out[n.memberId];
    if (s) s.notes += 1;
  }
  for (const v of rememberedVoices()) {
    const s = out[v.id];
    if (s) s.voice = true;
  }
  return out;
}
