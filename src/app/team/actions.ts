"use server";
import { revalidatePath } from "next/cache";
import { deleteMember, getMode, listDirectory, listMembers, saveMember } from "@/lib/db";
import { memberName } from "@/lib/member-name";
import { loginKey } from "@/lib/metrics";
import type { Member } from "@/lib/types";

export type Result = { ok: true } | { ok: false; error: string };
export interface MemberInput {
  id?: number;
  name: string;
  role: string;
  focus: number;
  jiraAccountId: string;
  githubLogin: string;
  groupName: string;
}

const fail = (error: string): Result => ({ ok: false, error });
const done = (): Result => {
  revalidatePath("/", "layout");
  return { ok: true };
};
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim().length <= max ? v.trim() : null);
const find = (id: unknown) => listMembers().find((m) => m.id === id);
const GONE = "That person is no longer on the team. Reload the page.";
const STALE = "Troop now shows other data than this page. Reload the page.";

/** Names the other member holding a Jira account or GitHub login, if any. */
function clash(m: { id?: number; jiraAccountId: string | null; githubLogin: string | null }): string | null {
  const members = listMembers();
  for (const o of members) {
    if (o.id === m.id) continue;
    if (m.jiraAccountId && o.jiraAccountId === m.jiraAccountId)
      return `That Jira account is already linked to ${memberName(o, members)}.`;
    if (m.githubLogin && o.githubLogin && loginKey(o.githubLogin) === loginKey(m.githubLogin))
      return `That GitHub login is already linked to ${memberName(o, members)}.`;
  }
  return null;
}
function write(m: Omit<Member, "id"> & { id?: number }): Result {
  const taken = clash(m);
  if (taken) return fail(taken);
  try {
    saveMember(m);
  } catch (e) {
    if (e instanceof Error && e.message.includes("UNIQUE"))
      return fail("That Jira account or GitHub login is already linked to someone else.");
    throw e;
  }
  return done();
}

export async function submitMember(input: MemberInput, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!input || typeof input !== "object") return fail("Nothing to save.");
  const old = input.id === undefined ? undefined : find(input.id);
  if (input.id !== undefined && !old) return fail(GONE);
  const name = text(input.name, 80),
    role = text(input.role, 80);
  const jira = text(input.jiraAccountId, 128),
    github = text(input.githubLogin, 64),
    group = text(input.groupName, 40);
  if (!name) return fail("Enter a name of up to 80 characters.");
  if (role === null) return fail("Keep the role under 80 characters.");
  if (jira === null || github === null) return fail("That account name is too long.");
  if (group === null) return fail("Keep the group under 40 characters.");
  if (!Number.isInteger(input.focus) || input.focus < 0 || input.focus > 100)
    return fail("Focus must be a whole number from 0 to 100.");
  return write({
    id: old?.id,
    name,
    role,
    groupName: group.replace(/\s+/g, " "),
    focus: input.focus,
    jiraAccountId: jira || null,
    githubLogin: github || null,
    active: old?.active ?? true,
  });
}

export async function linkAccount(
  id: number,
  source: "jira" | "github",
  account: string,
  page: unknown,
): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  const m = find(id);
  if (!m) return fail(GONE);
  if (source !== "jira" && source !== "github") return fail("Unknown source.");
  if (!listDirectory().some((u) => u.source === source && u.id === account))
    return fail("That account is not in the directory.");
  return write({ ...m, ...(source === "jira" ? { jiraAccountId: account } : { githubLogin: account }) });
}

export async function setActive(id: number, active: boolean, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  const m = find(id);
  if (!m) return fail(GONE);
  if (typeof active !== "boolean") return fail("Unknown state.");
  return write({ ...m, active });
}

export async function removeMember(id: number, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!find(id)) return fail(GONE);
  deleteMember(id);
  return done();
}

export async function addFromJira(ids: string[], page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100) return fail("Tick between 1 and 100 people.");
  const users = listDirectory().filter((u) => u.source === "jira");
  const wanted = new Set(ids);
  const picked = users.filter((u) => wanted.has(u.id));
  if (picked.length !== wanted.size) return fail("Someone on that list is not in Jira any more. Reload the page.");
  const taken = new Set(listMembers().map((m) => m.jiraAccountId));
  for (const u of picked) {
    if (taken.has(u.id)) continue;
    saveMember({
      name: u.name,
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: u.id,
      githubLogin: null,
      active: true,
    });
  }
  return done();
}
