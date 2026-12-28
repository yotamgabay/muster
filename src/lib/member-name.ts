import type { Member } from "./types";

/**
 * The name a member goes by on a meeting. Namesakes are told apart by role, or else by their place among them, so
 * each keeps one name of their own. Every member is passed, inactive ones too, so a name does not change between lists.
 */
type Named = Pick<Member, "id" | "name" | "role">;

export function memberName(m: Named, members: Named[]): string {
  const same = members.filter((x) => x.name === m.name).sort((a, b) => a.id - b.id);
  if (same.length < 2) return m.name;
  if (m.role && same.every((x) => x.id === m.id || x.role !== m.role)) return `${m.name} (${m.role})`;
  return `${m.name} (${same.findIndex((x) => x.id === m.id) + 1})`;
}
