/**
 * Whose a task is, and whether it is the lead's. Pure: no database here, so the same rules serve the meeting page,
 * the follow-up, the documents and Ask.
 */
import { memberName } from "../member-name";
import { foldName } from "../names";
import type { Member } from "../types";

/** A person a task or a voice names: a team member (memberId) or someone typed by name (memberId null). */
export type Assignee = { memberId: number | null; name: string };
/** The lead, as stored in settings. */
export type Me = { memberId: number | null; name: string };
export type Bucket = "mine" | "others" | "unassigned";

/**
 * The lead as the app shows them. A lead who is a team member takes the member's current name, with the mark that tells
 * namesakes apart, so a rename or a namesake never leaves a stale copy. Else `me` as stored. Null when no lead is set.
 */
export function leadOf(me: Me | null | undefined, members: Pick<Member, "id" | "name" | "role">[]): Me | null {
  if (!me) return null;
  const member = me.memberId === null ? undefined : members.find((m) => m.id === me.memberId);
  return member ? { memberId: member.id, name: memberName(member, members) } : me;
}

/** The part of a point these rules read. */
export type Claimable = { memberId: number | null; owner: string; mine?: boolean | null };
/** The part of a voice these rules read. */
export type VoiceLike = { memberId: number | null; name: string; suggested: boolean | number };

/**
 * Who a point is for: the point's own member or name when it has one; else the voice it came from, but only a
 * confirmed voice that has a member or a name. A suggested voice names nobody.
 */
export function assigneeOf(p: Claimable, voice: VoiceLike | undefined): Assignee | null {
  if (p.memberId !== null || p.owner !== "") return { memberId: p.memberId, name: p.owner };
  if (voice && !voice.suggested && (voice.memberId !== null || voice.name !== ""))
    return { memberId: voice.memberId, name: voice.name };
  return null;
}

/**
 * Same person. A task that names a member is matched by member id only, so a deleted member never matches again.
 * A task without a member id is matched by name, ignoring case and spacing.
 */
export function isMe(a: Assignee | null, me: Me | null | undefined): boolean {
  if (!a || !me) return false;
  if (a.memberId !== null) return me.memberId !== null && a.memberId === me.memberId;
  return !!me.name && foldName(a.name) === foldName(me.name);
}

/**
 * mine = true is always the lead's. mine = false takes the lead's own task out of "mine". Otherwise the task is the
 * lead's when its assignee is them, others' when someone else is named, and unassigned when nobody is.
 */
export function bucketOf(p: Claimable, a: Assignee | null, me: Me | null | undefined): Bucket {
  if (p.mine === true) return "mine";
  if (isMe(a, me) && p.mine !== false) return "mine";
  if (a && !isMe(a, me)) return "others";
  return "unassigned";
}
