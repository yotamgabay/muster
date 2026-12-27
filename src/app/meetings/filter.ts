import { MEETING_KINDS, type MeetingKind } from "@/lib/types";

/** What a meeting list is filtered by: one kind (null for all) and any of these team members (none for all). */
export type Filter = { kind: MeetingKind | null; who: number[] };
type Row = { kind: MeetingKind; people: number[] };

/** The kinds and people a list offers, and what the address chooses from them. Unknown ids are ignored. */
export function picked(rows: Row[], params: URLSearchParams): Filter & { kinds: MeetingKind[] } {
  const kinds = MEETING_KINDS.filter((k) => rows.some((r) => r.kind === k));
  const known = new Set(rows.flatMap((r) => r.people));
  const kind = kinds.find((k) => k === params.get("kind")) ?? null;
  const asked = params.getAll("who").filter((w) => /^\d+$/.test(w));
  const who = [...new Set(asked.map(Number))].filter((id) => known.has(id));
  return { kinds, kind, who };
}

/** Any of the chosen people counts: a meeting with A or B lists under either. */
export function matches(row: Row, { kind, who }: Filter): boolean {
  return (kind === null || row.kind === kind) && (who.length === 0 || who.some((id) => row.people.includes(id)));
}

/** What a search keeps from the address: a known kind, and the people as the address names them. */
export function kept(params: URLSearchParams): { kind: MeetingKind | null; who: string[] } {
  return {
    kind: MEETING_KINDS.find((k) => k === params.get("kind")) ?? null,
    who: [...new Set(params.getAll("who").filter((w) => /^\d+$/.test(w)))],
  };
}
