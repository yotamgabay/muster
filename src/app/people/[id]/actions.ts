"use server";
import { revalidatePath } from "next/cache";
import { today } from "@/lib/dates";
import { addNote, deleteNote, getMode, listMembers, setNoteDone } from "@/lib/db";

export type Result = { ok: boolean; message: string };
const done = (): Result => {
  revalidatePath("/", "layout");
  return { ok: true, message: "" };
};
const fail = (message: string): Result => ({ ok: false, message });
const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const STALE = "Muster now shows other data than this page. Reload the page.";

export async function createNote(memberId: unknown, text: unknown, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isId(memberId) || !listMembers().some((m) => m.id === memberId))
    return fail("That person is no longer on the team.");
  const clean = typeof text === "string" ? text.trim() : "";
  if (!clean || clean.length > 1000) return fail("Write a note of up to 1000 characters.");
  addNote(memberId, today(), clean);
  return done();
}
export async function tickNote(id: unknown, ticked: unknown, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isId(id) || typeof ticked !== "boolean") return fail("That note no longer exists.");
  if (!setNoteDone(id, ticked)) return fail("That note no longer exists.");
  return done();
}
export async function removeNote(id: unknown, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isId(id)) return fail("That note no longer exists.");
  if (!deleteNote(id)) return fail("That note no longer exists.");
  return done();
}
