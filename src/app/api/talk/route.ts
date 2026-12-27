import { busy, recordingNow } from "@/lib/meetings/recording";
import { hearSaid, talking } from "@/lib/meetings/talk";
import { MAX_BYTES, MIN_BYTES, RECORDING, TRANSCRIBING } from "@/lib/talk";

export const dynamic = "force-dynamic";

const say = (status: number, message: string, code?: string) =>
  Response.json(code ? { code, message } : { message }, { status });

/**
 * Talking to Shlomi: one spoken sentence goes in, the words come back. Refused while a meeting is recorded or
 * transcribed, since the speech model is the meeting's own. Nothing is saved.
 */
export async function POST(req: Request) {
  // Server actions check this by themselves; here a page on another site must not make this computer listen.
  const origin = req.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== req.headers.get("host"))
    return say(403, "Not allowed.");
  // Checked first: a meeting being recorded is also busy, and the lead should hear why.
  if (recordingNow()) return say(409, RECORDING, "RECORDING");
  if (busy()) return say(409, TRANSCRIBING, "TRANSCRIBING");
  if (Number(req.headers.get("content-length")) > MAX_BYTES) return say(413, "That is too long to hear.");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_BYTES) return say(413, "That is too long to hear.");
  if (bytes.length % 2 || bytes.length < MIN_BYTES) return say(400, "That is not sound, or it is too short.");
  // Checked and taken in the same step, so two talks at once cannot both start.
  if (talking()) return say(409, "Muster is still writing down the last thing you said.");
  const heard = await hearSaid(bytes, req.signal);
  if ("error" in heard) return say(500, heard.error);
  return Response.json({ text: heard.text });
}
