"use server";
import { revalidatePath } from "next/cache";
import { deleteNote } from "@/lib/knowledge/store";

/** Deletes one kept note. False when it is already gone. */
export async function removeNote(id: number): Promise<{ ok: boolean }> {
  if (!Number.isInteger(id) || id < 1) return { ok: false };
  const ok = deleteNote(id);
  if (ok) revalidatePath("/", "layout");
  return { ok };
}
