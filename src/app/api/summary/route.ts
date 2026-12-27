import { startSummary } from "@/app/meetings/start-summary";

/**
 * Starts a summary from Muster's own page. Writing one waits for LiteLLM to list its models, and a server action waits
 * its turn behind the others in the tab, so every save would wait too. A route handler gets no origin check from
 * Next, so the Origin is checked here.
 */
export async function POST(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (req.headers.get("origin") !== `http://${host}`)
    return Response.json({ message: "Not allowed." }, { status: 403 });
  const body = await req.json().catch(() => null);
  return Response.json(await startSummary(body?.id, body?.model, body?.fresh, body?.from));
}
