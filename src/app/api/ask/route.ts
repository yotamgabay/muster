import { parseChips, respond } from "@/lib/ask-panel";
import { listPullActivity, loadSnapshot } from "@/lib/db";
import { listAllPoints, listAllVoices, listMeetings } from "@/lib/meetings/store";

export const dynamic = "force-dynamic";

/** Ask Shlomi's answer for the chips in `q` (JSON). Read only: it never changes data. */
export function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("q");
  let input: unknown;
  try {
    input = JSON.parse(raw ?? "");
  } catch {
    return Response.json({ error: "The question is not valid JSON." }, { status: 400 });
  }
  const parsed = parseChips(input);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const result = respond(
    parsed.chips,
    {
      snapshot: loadSnapshot(),
      activity: listPullActivity(),
      meetings: listMeetings(),
      voices: listAllVoices(),
      points: listAllPoints(),
    },
    new Date(),
  );
  if ("error" in result) return Response.json(result, { status: 400 });
  return Response.json(result);
}
