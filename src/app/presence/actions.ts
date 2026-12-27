"use server";
import { revalidatePath } from "next/cache";
import { dayRange, isDay, today } from "@/lib/dates";
import { getMode, listMembers, listPresence, loadSnapshot, setPresence } from "@/lib/db";
import { isWorkingDay } from "@/lib/metrics";
import { PRESENCE, type PresenceStatus } from "@/lib/types";

export type Result = { ok: true; count: number } | { ok: false; error: string };
type Cell = { memberId: number; day: string };

const MAX = 400;
const fail = (error: string): Result => ({ ok: false, error });
const STALE = "Muster now shows other data than this page. Reload the page.";
const isStatus = (v: unknown): v is PresenceStatus | null => v === null || (PRESENCE as readonly unknown[]).includes(v);
const memberIds = () => new Set(listMembers().map((m) => m.id));

function save(cells: Cell[], status: PresenceStatus | null): Result {
  if (cells.length) {
    setPresence(cells, status);
    revalidatePath("/", "layout");
  }
  return { ok: true, count: cells.length };
}

export async function paint(cells: Cell[], status: PresenceStatus | null, page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isStatus(status)) return fail("Unknown status.");
  if (!Array.isArray(cells) || cells.length < 1 || cells.length > MAX) return fail(`Pick between 1 and ${MAX} cells.`);
  const known = memberIds();
  if (!cells.every((c) => c && known.has(c.memberId) && isDay(c.day)))
    return fail("That person or day does not exist. Reload the page.");
  return save(
    cells.map((c) => ({ memberId: c.memberId, day: c.day })),
    status,
  );
}

export async function markOfficeToday(page: unknown): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  const day = today();
  if (!isWorkingDay(loadSnapshot(), null, day)) return fail("Today is not a working day.");
  const marked = new Set(listPresence(day, day).map((p) => p.memberId));
  return save(
    listMembers()
      .filter((m) => m.active && !marked.has(m.id))
      .map((m) => ({ memberId: m.id, day })),
    "office",
  );
}

export async function bookRange(
  memberId: number,
  from: string,
  to: string,
  status: PresenceStatus | null,
  page: unknown,
): Promise<Result> {
  if (page !== getMode()) return fail(STALE);
  if (!isStatus(status)) return fail("Unknown status.");
  if (!memberIds().has(memberId)) return fail("Pick a person.");
  if (!isDay(from) || !isDay(to)) return fail("Enter both dates.");
  if (to < from) return fail("The last day is before the first day.");
  // Check the span before building the list, so a typo in the year cannot create a huge range.
  if ((Date.parse(to) - Date.parse(from)) / 864e5 >= MAX) return fail(`Pick a range of at most ${MAX} days.`);
  const snapshot = loadSnapshot();
  const days = dayRange(from, to).filter((day) => isWorkingDay(snapshot, null, day));
  if (!days.length) return fail("There are no working days in that range.");
  return save(
    days.map((day) => ({ memberId, day })),
    status,
  );
}
