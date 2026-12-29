import { chat, type History } from "@/lib/ask-chat";
import { parseChips, respond } from "@/lib/ask-panel";
import { connectedSources, getMode, listPullActivity, loadSnapshot } from "@/lib/db";
import { listAllPoints, listAllVoices, listMeetings } from "@/lib/meetings/store";

export const dynamic = "force-dynamic";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** The earlier turns the page sent: at most 6, each a question, an answer and up to 8 refs. Null when anything is off. */
function parseHistory(value: unknown): History[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 6) return null;
  const turns: History[] = [];
  for (const turn of value) {
    if (!isObject(turn) || !onlyKeys(turn, ["q", "a", "refs"])) return null;
    const { q, a, refs } = turn;
    if (!isText(q, 500) || !isText(a, 2000)) return null;
    if (refs === undefined) turns.push({ q, a });
    else if (Array.isArray(refs) && refs.length <= 8 && refs.every((r) => isText(r, 200))) turns.push({ q, a, refs });
    else return null;
  }
  return turns;
}

/**
 * A question for Ask Shlomi's chat, answered by the lead's LiteLLM server from read-only tools. A route handler gets no
 * origin check from Next, so the Origin is checked here. Nothing is written.
 */
export async function POST(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (req.headers.get("origin") !== `http://${host}`)
    return Response.json({ message: "Not allowed." }, { status: 403 });
  const body: unknown = await req.json().catch(() => null);
  if (!isObject(body) || !onlyKeys(body, ["question", "history"]) || typeof body.question !== "string")
    return Response.json({ message: "The question must be text." }, { status: 400 });
  const question = body.question.trim();
  if (question.length < 1 || question.length > 500)
    return Response.json({ message: "The question must be 1 to 500 characters." }, { status: 400 });
  const history = parseHistory(body.history);
  if (history === null) return Response.json({ message: "The earlier turns are not valid." }, { status: 400 });
  return Response.json(await chat(question, history, { signal: req.signal }));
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

  // Sample data always shows; otherwise stored GitHub data counts only while GitHub is connected.
  const showGithub = getMode() === "demo" || connectedSources().includes("github");
  const snapshot = loadSnapshot();
  const result = respond(
    parsed.chips,
    {
      snapshot: showGithub ? snapshot : { ...snapshot, pulls: [] },
      activity: showGithub ? listPullActivity() : [],
      // 1:1s are private: they never reach Ask Shlomi.
      meetings: listMeetings().filter((m) => m.kind !== "oneonone"),
      voices: listAllVoices(),
      points: listAllPoints(),
      githubOff: !showGithub,
    },
    new Date(),
  );
  if ("error" in result) return Response.json(result, { status: 400 });
  return Response.json(result);
}
