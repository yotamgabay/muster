import { revalidatePath } from "next/cache";
import { connectedSources, getMode } from "@/lib/db";
import { syncFailed } from "@/lib/freshness";
import { syncGithub, syncJira } from "@/lib/sync";

type Result = { ok: boolean; message: string };
type Source = "jira" | "github" | "all";
const fail = (message: string): Result => ({ ok: false, message });
const DEMO = "Connections are off while you are looking at the sample team. Switch to your own data first.";

/**
 * Syncs Jira, GitHub or both, from Muster's own page. A sync can take minutes, and a server action waits its turn
 * behind the others in the tab, so every save would wait until it ended. A route handler gets no origin check from
 * Next, so the Origin is checked here.
 */
export async function POST(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (req.headers.get("origin") !== `http://${host}`)
    return Response.json({ message: "Not allowed." }, { status: 403 });
  const source: unknown = (await req.json().catch(() => null))?.source;
  if (source !== "jira" && source !== "github" && source !== "all")
    return Response.json(fail("Unknown connection."), { status: 400 });
  return Response.json(await run(source));
}

async function run(source: Source): Promise<Result> {
  if (getMode() === "demo") return fail(DEMO);
  if (source !== "all") {
    const result = await (source === "jira" ? syncJira() : syncGithub());
    revalidatePath("/", "layout");
    return result;
  }
  const sources = connectedSources();
  if (!sources.length) return fail("Connect Jira or GitHub in Settings first.");
  // Each saves on its own, so one failure does not stop the other.
  const results = await Promise.all(sources.map((s) => (s === "jira" ? syncJira() : syncGithub())));
  revalidatePath("/", "layout");
  const failedSources = sources.filter((_, i) => results[i]?.ok === false);
  if (failedSources.length) return fail(syncFailed(failedSources));
  return { ok: true, message: "Synced." };
}
