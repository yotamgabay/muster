import { getMode } from "@/lib/db";
import { busy } from "@/lib/meetings/recording";
import { talking } from "@/lib/meetings/talk";
import { feed, forget, stop } from "@/lib/knowledge/listener";

export const dynamic = "force-dynamic";

/** Two seconds of sound at 16 kHz, 16 bit, is 64 kB: the page sends it every two seconds, so 1 MB is far more. */
const MAX_BYTES = 1_048_576;

const say = (status: number, message: string, code?: string) =>
  Response.json(code ? { code, message } : { message }, { status });

/** The Origin check, as talk's route does: a page on another site must not make this computer listen. */
const foreign = (req: Request) => {
  const origin = req.headers.get("origin");
  return !origin || !URL.canParse(origin) || new URL(origin).host !== req.headers.get("host");
};

/**
 * Passive listening: the page sends the lead's sound every two seconds, and gets back the worker's numbers. Refused
 * on sample data, while the microphone belongs to a meeting or a question, and the worker is stopped then.
 */
export async function POST(req: Request) {
  if (foreign(req)) return say(403, "Not allowed.");
  if (getMode() === "demo") {
    stop();
    return say(409, "Listening is off on sample data.", "DEMO");
  }
  if (busy() || talking()) {
    stop();
    return say(409, "The microphone is in use by a meeting or a question.", "BUSY");
  }
  if (Number(req.headers.get("content-length")) > MAX_BYTES) return say(413, "That is too much sound at once.");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_BYTES) return say(413, "That is too much sound at once.");
  return Response.json(feed(bytes));
}

/** `?forget=1` deletes the last two minutes of notes too. Otherwise listening simply stops. */
export async function DELETE(req: Request) {
  if (foreign(req)) return say(403, "Not allowed.");
  if (new URL(req.url).searchParams.get("forget") === "1") return Response.json({ removed: forget() });
  stop();
  return Response.json({ removed: 0 });
}
