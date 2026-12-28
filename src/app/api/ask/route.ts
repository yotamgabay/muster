import { freeQuery } from "@/lib/ask-free";
import { parseChips, respond } from "@/lib/ask-panel";
import { connectedSources, getMode, listPullActivity, loadSnapshot } from "@/lib/db";
import { listAllPoints, listAllVoices, listMeetings } from "@/lib/meetings/store";

export const dynamic = "force-dynamic";

/**
 * A sentence the plain rules did not understand, turned into the query by the lead's LiteLLM server. A route handler gets
 * no origin check from Next, so the Origin is checked here. Nothing is written.
 */
export async function POST(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (req.headers.get("origin") !== `http://${host}`)
    return Response.json({ message: "Not allowed." }, { status: 403 });
  const body: unknown = await req.json().catch(() => null);
  const keys = typeof body === "object" && body !== null ? Object.keys(body) : [];
  const sentence = (body as { sentence?: unknown } | null)?.sentence;
  if (keys.length !== 1 || keys[0] !== "sentence" || typeof sentence !== "string")
    return Response.json({ message: "The sentence must be text." }, { status: 400 });
  const trimmed = sentence.trim();
  if (trimmed.length < 1 || trimmed.length > 500)
    return Response.json({ message: "The sentence must be 1 to 500 characters." }, { status: 400 });
  return Response.json(await freeQuery(trimmed, loadSnapshot().members));
}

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

  // Sample data always shows; otherwise stored GitHub activity counts only while GitHub is connected.
  const showGithub = getMode() === "demo" || connectedSources().includes("github");
  const result = respond(
    parsed.chips,
    {
      snapshot: loadSnapshot(),
      activity: showGithub ? listPullActivity() : [],
      meetings: listMeetings(),
      voices: listAllVoices(),
      points: listAllPoints(),
      githubOff: !showGithub,
    },
    new Date(),
  );
  if ("error" in result) return Response.json(result, { status: 400 });
  return Response.json(result);
}
