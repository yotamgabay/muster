import { addDays, today } from "@/lib/dates";
import { getMode, loadSnapshot } from "@/lib/db";
import { candidates } from "@/lib/headsup-rules";
import { recordingNow, sounding } from "@/lib/meetings/recording";
import { openTodos, recentRecordings } from "@/lib/meetings/store";

export const dynamic = "force-dynamic";

/** The heads-ups for the monkey helper, and whether a meeting is being recorded, so that it stays quiet. */
export function GET() {
  const mode = getMode();
  const recordings = recentRecordings(addDays(today(), -14), mode).map((r) => ({
    ...r,
    sounding: sounding(r.meetingId, mode),
  }));
  return Response.json({
    recording: recordingNow(),
    items: candidates(
      loadSnapshot(),
      { recordings, todos: openTodos().filter((p) => p.meetingKind !== "oneonone") },
      new Date(),
      `${mode}:`,
    ),
  });
}
