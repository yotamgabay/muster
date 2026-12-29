import { createReadStream } from "node:fs";
import { ReadableStream as WebStream } from "node:stream/web";
import {
  lastWords,
  liveLines,
  MAX_BYTES,
  RATE,
  RECORDED,
  setQuiet,
  soundBytes,
  soundFile,
  takesSound,
  writeSound,
} from "@/lib/meetings/recording";
import { getMeeting, getRecording } from "@/lib/meetings/store";
import { onBattery } from "@/lib/power";

type Context = { params: Promise<{ id: string }> };
const MAX_PIECE = 8_000_000;
const HEADER = 44;

const meetingId = async (c: Context) => {
  const { id } = await c.params;
  return /^[1-9]\d{0,9}$/.test(id) ? Number(id) : 0;
};
const say = (status: number, message: string) => Response.json({ message }, { status });

/** Adds a piece of sound at ?at=<bytes>. Sent by the recorder while the meeting is still going on. */
export async function POST(req: Request, c: Context) {
  // Server actions check this by themselves; here a page on another site must be kept from writing.
  const origin = req.headers.get("origin");
  if (!origin || new URL(origin).host !== req.headers.get("host")) return say(403, "Not allowed.");
  const id = await meetingId(c);
  if (!id || !takesSound(id, getRecording(id, RECORDED)?.state, RECORDED))
    return say(404, "That recording no longer exists.");
  const at = Number(new URL(req.url).searchParams.get("at"));
  if (Number(req.headers.get("content-length")) > MAX_PIECE) return say(413, "That piece is too big.");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (!Number.isInteger(at) || at < 0 || at % 2 || bytes.length % 2 || !bytes.length || bytes.length > MAX_PIECE)
    return say(400, "That is not sound.");
  if (at + bytes.length > MAX_BYTES) return say(413, "A recording can be 6 hours long at most.");
  if (!writeSound(id, at, bytes, RECORDED)) return say(409, "A piece is missing.");
  // Sent with ?quiet=1 while the page is hidden or on battery; the captions then wait.
  // A page whose browser cannot tell the power sends x-ask-power; then the server says so with x-on-battery.
  const battery = req.headers.has("x-ask-power") && onBattery();
  setQuiet(id, new URL(req.url).searchParams.get("quiet") === "1" || battery, RECORDED);
  // The answer carries the words made out, for the recording screen: ?after=N leaves out the lines it already has.
  const words = lastWords(id, RECORDED);
  const headers: Record<string, string> = battery ? { "x-on-battery": "1" } : {};
  if (!words) return new Response(null, { status: 204, headers });
  const after = Math.max(0, Math.trunc(Number(new URL(req.url).searchParams.get("after"))) || 0);
  return Response.json({ words, ...liveLines(id, after, RECORDED) }, { headers });
}

function wavHeader(bytes: number) {
  const h = Buffer.alloc(HEADER);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + bytes, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(bytes, 40);
  return h;
}
async function* wav(file: string, size: number, from: number, to: number) {
  if (from < HEADER) yield wavHeader(size).subarray(from, Math.min(HEADER, to + 1));
  if (to >= HEADER) yield* createReadStream(file, { start: Math.max(0, from - HEADER), end: to - HEADER });
}

/** The recording as a WAV file. Players ask for ranges, so jumping to a line does not load what came before. */
export async function GET(req: Request, c: Context) {
  const id = await meetingId(c);
  const size = id && getMeeting(id) ? soundBytes(id) : 0;
  if (!size) return say(404, "There is no recording.");
  const total = size + HEADER;
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "");
  const from = m ? Number(m[1]) : 0;
  const to = m?.[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
  if (from > to) return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
  return new Response(WebStream.from(wav(soundFile(id), size, from, to)) as ReadableStream, {
    status: m ? 206 : 200,
    headers: {
      "content-type": "audio/wav",
      "content-length": String(to - from + 1),
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "cross-origin-resource-policy": "same-origin",
      ...(m ? { "content-range": `bytes ${from}-${to}/${total}` } : {}),
    },
  });
}
