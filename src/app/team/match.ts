import type { DirectoryUser, Member } from "@/lib/types";

const words = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** Same person, going by a display name or a login such as "danaok" or "mlindq". */
function similar(member: string, user: DirectoryUser): boolean {
  const a = words(member);
  if (!a.length) return false;
  const full = a.join("");
  return [user.name, user.id].some((candidate) => {
    const b = words(candidate);
    const other = b.join("");
    if (!other) return false;
    if (full === other || [...a].sort().join() === [...b].sort().join()) return true;
    if (full.length > 6 && distance(full, other) <= 1) return true;
    if (user.source !== "github" || a.length < 2) return false;
    const first = a[0]!,
      last = a[a.length - 1]!;
    const startsLast = (rest: string, min: number) => rest.length >= min && last.startsWith(rest);
    return (
      (other.startsWith(first) && startsLast(other.slice(first.length), 1)) ||
      (other[0] === first[0] && startsLast(other.slice(1), 3))
    );
  });
}

export interface Suggestion {
  source: "jira" | "github";
  id: string;
  name: string;
}

/** Offered only when exactly one free account looks right. */
export function suggestLinks(member: Member, members: Member[], directory: DirectoryUser[]): Suggestion[] {
  return (["jira", "github"] as const).flatMap((source) => {
    if (source === "jira" ? member.jiraAccountId : member.githubLogin) return [];
    const taken = new Set(members.map((m) => (source === "jira" ? m.jiraAccountId : m.githubLogin?.toLowerCase())));
    const hits = directory.filter(
      (u) =>
        u.source === source && !taken.has(source === "jira" ? u.id : u.id.toLowerCase()) && similar(member.name, u),
    );
    return hits.length === 1 ? [{ source, id: hits[0]!.id, name: hits[0]!.name }] : [];
  });
}
