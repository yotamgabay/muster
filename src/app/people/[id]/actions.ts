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
// Messages are codes; notes.tsx shows them in the page's language (strings: person.err).
export async function createNote(memberId: unknown, text: unknown, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail("stale");
  if (!isId(memberId) || !listMembers().some((m) => m.id === memberId)) return fail("noPerson");
  const clean = typeof text === "string" ? text.trim() : "";
  if (!clean || clean.length > 1000) return fail("noteLength");
  addNote(memberId, today(), clean);
  return done();
}
export async function tickNote(id: unknown, ticked: unknown, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail("stale");
  if (!isId(id) || typeof ticked !== "boolean") return fail("noNote");
  if (!setNoteDone(id, ticked)) return fail("noNote");
  return done();
}
export async function removeNote(id: unknown, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail("stale");
  if (!isId(id)) return fail("noNote");
  if (!deleteNote(id)) return fail("noNote");
  return done();
}
