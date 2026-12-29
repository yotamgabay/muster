"use server";
import { revalidatePath } from "next/cache";
import { today } from "@/lib/dates";
import { getSettings, saveSettings } from "@/lib/db";

/** Hides a Today item until tomorrow. Older snoozes are dropped. */
export async function snooze(id: string) {
  if (typeof id !== "string" || !/^(task|pull):.{1,300}$/.test(id)) return;
  const now = today();
  const kept = Object.fromEntries(Object.entries(getSettings().todaySnooze ?? {}).filter(([, day]) => day === now));
  saveSettings({ todaySnooze: { ...kept, [id]: now } });
  revalidatePath("/", "layout");
}
