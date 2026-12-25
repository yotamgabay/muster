import { loginKey } from "@/lib/metrics";
import type { DirectoryUser, Member } from "@/lib/types";

const words = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** True when at most one character was added, dropped or changed. */
function nearlySame(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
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
    if (full.length > 6 && nearlySame(full, other)) return true;
    const [first] = a;
    const last = a.at(-1);
    if (user.source !== "github" || a.length < 2 || !first || !last) return false;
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
    const account = (m: Member) => (source === "jira" ? m.jiraAccountId : m.githubLogin && loginKey(m.githubLogin));
    if (account(member)) return [];
    const key = (id: string) => (source === "jira" ? id : loginKey(id));
    const taken = new Set(members.map(account));
    const [hit, ...others] = directory.filter(
      (u) => u.source === source && !taken.has(key(u.id)) && similar(member.name, u),
    );
    return hit && !others.length ? [{ source, id: hit.id, name: hit.name }] : [];
  });
}
